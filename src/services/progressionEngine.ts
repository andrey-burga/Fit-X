/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Motor Determinista de Progresión y Autorregulación (v1.2)
 *
 * 0 tokens de IA. Cálculo puro e instantáneo sobre `executedWorkoutsHistory` y
 * `workoutHistory` para recomendar carga, repeticiones y series en la próxima sesión.
 */

import { getExerciseById } from '../data/exerciseCatalog';
import { WorkoutSessionRecord } from '../types';
import {
  EquipmentRequired,
  ExecutedWorkout,
  ExerciseTrackingMode,
  LiveExerciseSession,
  MUSCLE_SUBGROUP_META,
  MuscleGroup,
  MuscleSubgroup,
  PlannedExerciseConfig,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { canonicalizeExercise } from './workoutAnalyticsService';

export type ProgressionActionType =
  | 'increase_weight'
  | 'increase_reps'
  | 'consolidate'
  | 'reduce_fatigue'
  | 'baseline';

export interface ProgressionExerciseInput {
  exerciseId: string;
  exerciseName?: string;
  muscleGroup?: MuscleGroup | string;
  equipment?: EquipmentRequired | string;
  movementPattern?: string;
  trackingMode?: ExerciseTrackingMode;
  sets: number;
  repsMin: number;
  repsMax: number;
  targetRir?: number;
  targetWeightKg?: number;
}

export interface ProgressionRecentLogsInput {
  executedWorkouts: ExecutedWorkout[];
  workoutHistory?: WorkoutSessionRecord[];
  excludeWorkoutId?: string;
}

export interface ProgressionRecommendation {
  actionType: ProgressionActionType;
  badgeLabel: string;
  suggestedWeightKg: number | null;
  suggestedReps: number;
  suggestedSets: number;
  rationale: string;
  incrementKg?: number;
  lastWeightKg?: number | null;
  lastReps?: number | null;
  lastAvgRir?: number | null;
}

interface NormalizedSessionSet {
  setNumber: number;
  weightKg: number;
  reps: number;
  rir: number | null;
}

interface NormalizedExerciseSession {
  timestamp: number;
  dateIso: string;
  sets: NormalizedSessionSet[];
  workingWeightKg: number;
  medianReps: number;
  avgRir: number | null;
}

function normalizeName(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isLiveExerciseSession(
  ex: PlannedExerciseConfig | LiveExerciseSession | ProgressionExerciseInput
): ex is LiveExerciseSession {
  return Array.isArray((ex as LiveExerciseSession).sets);
}

function resolveExerciseInput(
  ex: PlannedExerciseConfig | LiveExerciseSession | ProgressionExerciseInput
): {
  exerciseId: string;
  exerciseName: string;
  subgroup: MuscleSubgroup;
  equipment: string;
  movementPattern: string;
  trackingMode: ExerciseTrackingMode;
  plannedSets: number;
  repsMin: number;
  repsMax: number;
  targetRir: number;
  targetWeightKg: number;
} {
  const catalog = getExerciseById(ex.exerciseId);

  if (isLiveExerciseSession(ex)) {
    const firstSet = ex.sets[0];
    const name = catalog?.name || ex.exerciseName || ex.exerciseId;
    const equipment = String(ex.equipment || catalog?.equipment || 'barra');
    const trackingMode: ExerciseTrackingMode =
      ex.trackingMode ||
      catalog?.trackingMode ||
      (equipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps');
    const repsMin = Math.max(1, firstSet?.targetRepsMin ?? 8);
    const repsMax = Math.max(repsMin, firstSet?.targetRepsMax ?? repsMin);
    const plannedWeight = firstSet?.weightKg && firstSet.weightKg > 0 ? firstSet.weightKg : 0;
    return {
      exerciseId: ex.exerciseId,
      exerciseName: name,
      subgroup: normalizeMuscleSubgroup(ex.muscleGroup || catalog?.muscleGroup, name),
      equipment,
      movementPattern: String(ex.movementPattern || catalog?.movementPattern || 'compuesto'),
      trackingMode,
      plannedSets: Math.max(1, ex.sets.length || 3),
      repsMin,
      repsMax,
      targetRir: firstSet?.targetRir ?? 2,
      targetWeightKg: plannedWeight,
    };
  }

  const name = catalog?.name || ex.exerciseName || ex.exerciseId;
  const equipment = String(ex.equipment || catalog?.equipment || 'barra');
  const trackingMode: ExerciseTrackingMode =
    ex.trackingMode ||
    catalog?.trackingMode ||
    (equipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps');
  const repsMin = Math.max(1, ex.repsMin || 8);
  const repsMax = Math.max(repsMin, ex.repsMax || repsMin);

  return {
    exerciseId: ex.exerciseId,
    exerciseName: name,
    subgroup: normalizeMuscleSubgroup(ex.muscleGroup || catalog?.muscleGroup, name),
    equipment,
    movementPattern: String(
      (ex as ProgressionExerciseInput).movementPattern || catalog?.movementPattern || 'compuesto'
    ),
    trackingMode,
    plannedSets: Math.max(1, ex.sets || 3),
    repsMin,
    repsMax,
    targetRir: ex.targetRir ?? 2,
    targetWeightKg: ex.targetWeightKg && ex.targetWeightKg > 0 ? ex.targetWeightKg : 0,
  };
}

function getPracticalIncrementKg(
  equipment: string,
  movementPattern: string,
  currentWeightKg: number
): number {
  const eq = normalizeName(equipment);
  const pattern = normalizeName(movementPattern);
  const isIsolation = pattern === 'aislamiento';

  if (eq === 'mancuerna' || eq === 'kettlebell') {
    return currentWeightKg < 14 ? 1 : 2;
  }
  if (eq === 'peso_corporal' || eq === 'bandas') {
    return 1.25;
  }
  if (isIsolation && currentWeightKg < 25) {
    return 1.25;
  }
  return 2.5;
}

function roundToPracticalLoad(weightKg: number, equipment: string): number {
  if (weightKg <= 0) return 0;
  const eq = normalizeName(equipment);
  const step = eq === 'mancuerna' || eq === 'kettlebell' ? 1 : 1.25;
  const rounded = Math.round(weightKg / step) * step;
  return Math.round(rounded * 100) / 100;
}

function extractRecentSessions(
  exerciseId: string,
  exerciseName: string,
  recentLogs: ExecutedWorkout[] | ProgressionRecentLogsInput
): NormalizedExerciseSession[] {
  const executedWorkouts = Array.isArray(recentLogs) ? recentLogs : recentLogs.executedWorkouts;
  const fallbackHistory = Array.isArray(recentLogs) ? [] : recentLogs.workoutHistory || [];
  const excludeWorkoutId = Array.isArray(recentLogs) ? undefined : recentLogs.excludeWorkoutId;

  const targetCanon = canonicalizeExercise(exerciseId, exerciseName).canonicalId;
  const normalizedTargetName = normalizeName(exerciseName);

  const matchesExercise = (id?: string, name?: string): boolean => {
    if (id && id === exerciseId) return true;
    const normName = normalizeName(name);
    if (normalizedTargetName && normName && normName === normalizedTargetName) return true;
    const itemCanon = canonicalizeExercise(id || '', name || '').canonicalId;
    return Boolean(targetCanon && itemCanon && itemCanon === targetCanon);
  };

  const sessionMap = new Map<string, { timestamp: number; dateIso: string; sets: NormalizedSessionSet[] }>();

  for (const session of executedWorkouts) {
    if (excludeWorkoutId && session.id === excludeWorkoutId) continue;
    if (session.status && session.status !== 'completed') continue;
    if ((session.totalCompletedSets || 0) <= 0) continue;

    const dateIso = session.completedAt || session.startedAt;
    const timestamp = Date.parse(dateIso) || 0;
    const collectedSets: NormalizedSessionSet[] = [];

    for (const exSnap of session.exercisesSnapshot || []) {
      if (!matchesExercise(exSnap.exerciseId, exSnap.exerciseName)) continue;

      const working = (exSnap.sets || [])
        .filter(s => s.completed && s.type !== 'warmup' && s.reps > 0 && s.weightKg >= 0)
        .sort((a, b) => a.setNumber - b.setNumber);

      working.forEach((s, idx) => {
        collectedSets.push({
          setNumber: s.setNumber > 0 ? s.setNumber : idx + 1,
          weightKg: s.weightKg,
          reps: s.reps,
          rir: typeof s.rir === 'number' && Number.isFinite(s.rir) ? s.rir : null,
        });
      });
    }

    if (collectedSets.length > 0) {
      sessionMap.set(`exec:${session.id}`, {
        timestamp,
        dateIso,
        sets: collectedSets,
      });
    }
  }

  // Merge flat legacy workoutHistory records if they don't already belong to a mapped ExecutedWorkout
  const legacyBuckets = new Map<string, WorkoutSessionRecord[]>();
  for (const rec of fallbackHistory) {
    if (excludeWorkoutId && rec.executedWorkoutId === excludeWorkoutId) continue;
    if (!rec.completed || rec.setType === 'warmup' || rec.reps <= 0 || rec.weightKg < 0) continue;
    if (!matchesExercise(rec.exerciseId, rec.exerciseName)) continue;
    if (rec.executedWorkoutId && sessionMap.has(`exec:${rec.executedWorkoutId}`)) continue;

    const key = rec.executedWorkoutId
      ? `exec:${rec.executedWorkoutId}`
      : `day:${(rec.date || rec.createdAt || '').slice(0, 10)}`;
    const list = legacyBuckets.get(key);
    if (list) list.push(rec);
    else legacyBuckets.set(key, [rec]);
  }

  legacyBuckets.forEach((records, key) => {
    const sorted = [...records].sort((a, b) => {
      const aNum = a.setNumber ?? 0;
      const bNum = b.setNumber ?? 0;
      if (aNum > 0 && bNum > 0 && aNum !== bNum) return aNum - bNum;
      return (Date.parse(a.date || a.createdAt) || 0) - (Date.parse(b.date || b.createdAt) || 0);
    });
    const dateIso = sorted[sorted.length - 1]?.date || sorted[sorted.length - 1]?.createdAt || '';
    const timestamp = Date.parse(dateIso) || 0;
    sessionMap.set(key, {
      timestamp,
      dateIso,
      sets: sorted.map((r, idx) => ({
        setNumber: r.setNumber && r.setNumber > 0 ? r.setNumber : idx + 1,
        weightKg: r.weightKg,
        reps: r.reps,
        rir: typeof r.rir === 'number' && Number.isFinite(r.rir) ? r.rir : null,
      })),
    });
  });

  const normalized: NormalizedExerciseSession[] = [];
  sessionMap.forEach(entry => {
    const weights = entry.sets.map(s => s.weightKg);
    const repsArr = [...entry.sets.map(s => s.reps)].sort((a, b) => a - b);
    const rirs = entry.sets.map(s => s.rir).filter((r): r is number => r !== null);

    // Representative working weight: top working weight used in the session
    const workingWeightKg = Math.max(...weights);
    const mid = Math.floor(repsArr.length / 2);
    const medianReps =
      repsArr.length % 2 === 0
        ? Math.floor((repsArr[mid - 1] + repsArr[mid]) / 2)
        : repsArr[mid];
    const avgRir =
      rirs.length > 0 ? Math.round((rirs.reduce((sum, r) => sum + r, 0) / rirs.length) * 10) / 10 : null;

    normalized.push({
      timestamp: entry.timestamp,
      dateIso: entry.dateIso,
      sets: entry.sets,
      workingWeightKg,
      medianReps,
      avgRir,
    });
  });

  // Sort newest first and inspect last 3 completed sessions
  normalized.sort((a, b) => b.timestamp - a.timestamp);
  return normalized.slice(0, 3);
}

/**
 * Computes executed working sets per muscle subgroup over the last 7 days.
 */
export function computeWeeklySubgroupSetsMap(
  executedWorkouts: ExecutedWorkout[],
  referenceDate: Date = new Date()
): Record<MuscleSubgroup, number> {
  const counts = {} as Record<MuscleSubgroup, number>;
  (Object.keys(MUSCLE_SUBGROUP_META) as MuscleSubgroup[]).forEach(sg => {
    counts[sg] = 0;
  });

  const cutoffMs = referenceDate.getTime() - 7 * 24 * 60 * 60 * 1000;
  for (const session of executedWorkouts) {
    if (session.status !== 'completed') continue;
    const ts = Date.parse(session.completedAt || session.startedAt);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;

    for (const ex of session.exercisesSnapshot || []) {
      const workingCount = (ex.sets || []).filter(
        s => s.completed && s.type !== 'warmup' && s.reps > 0
      ).length;
      if (workingCount === 0) continue;
      const sg = normalizeMuscleSubgroup(ex.muscleGroup, ex.exerciseName);
      counts[sg] = (counts[sg] || 0) + workingCount;
    }
  }

  return counts;
}

/**
 * Pure deterministic progression and autoregulation engine.
 */
export function computeExerciseNextTarget(
  exercise: PlannedExerciseConfig | LiveExerciseSession | ProgressionExerciseInput,
  recentLogs: ExecutedWorkout[] | ProgressionRecentLogsInput,
  subGroupWeeklySets: number = 0
): ProgressionRecommendation {
  const info = resolveExerciseInput(exercise);
  const sessions = extractRecentSessions(info.exerciseId, info.exerciseName, recentLogs);
  const subgroupMeta = MUSCLE_SUBGROUP_META[info.subgroup];
  const subgroupLabel = formatMuscleSubgroupLabel(info.subgroup, info.exerciseName);
  const mrvWeeklySets = subgroupMeta?.recommendedMaxWeeklySets ?? 16;

  // 1. Baseline: no prior completed sessions
  if (sessions.length === 0) {
    const baseWeight = info.targetWeightKg > 0 ? info.targetWeightKg : null;
    return {
      actionType: 'baseline',
      badgeLabel: 'Línea base · RIR 2-3',
      suggestedWeightKg: baseWeight,
      suggestedReps: info.repsMin,
      suggestedSets: info.plannedSets,
      rationale: baseWeight
        ? `Sin registros previos para ${info.exerciseName}. Inicia con ${baseWeight} kg a ${info.repsMin} reps dejando 2–3 repeticiones en recámara (RIR 2-3) para calibrar tu base.`
        : `Primera sesión registrada en ${info.exerciseName}. Elige una carga controlada para ${info.repsMin}–${info.repsMax} reps a RIR 2–3 y establecer tu referencia.`,
      lastWeightKg: null,
      lastReps: null,
      lastAvgRir: null,
    };
  }

  const latest = sessions[0];
  const prev = sessions[1];
  const workingSets = latest.sets;
  const workingWeight = latest.workingWeightKg;

  const majorityThreshold = Math.max(1, Math.ceil(workingSets.length / 2));
  const setsAtMaxReps = workingSets.filter(s => s.reps >= info.repsMax).length;
  const setsAtMinReps = workingSets.filter(s => s.reps >= info.repsMin).length;
  const setsBelowMinReps = workingSets.filter(s => s.reps < info.repsMin).length;
  const setsAtZeroRir = workingSets.filter(s => s.rir !== null && s.rir <= 0).length;

  const noTechnicalFailure = latest.avgRir === null || latest.avgRir >= 1;
  const hitUpperLimitMajority = setsAtMaxReps >= majorityThreshold;
  const metMinMajority = setsAtMinReps >= majorityThreshold;
  const failedMinMajority = setsBelowMinReps >= majorityThreshold;

  const prevChainedRirZero =
    sessions.length >= 2 &&
    latest.avgRir !== null &&
    latest.avgRir <= 0.5 &&
    prev.avgRir !== null &&
    prev.avgRir <= 0.5;

  const performanceDropped =
    Boolean(prev) &&
    (latest.workingWeightKg < prev!.workingWeightKg ||
      (latest.workingWeightKg === prev!.workingWeightKg && latest.medianReps < prev!.medianReps));

  const highWeeklyVolume = subGroupWeeklySets > mrvWeeklySets;

  // 2. Fatigue dissipation / Deload trigger
  if (
    (prevChainedRirZero && (performanceDropped || failedMinMajority)) ||
    (highWeeklyVolume && (failedMinMajority || (latest.avgRir !== null && latest.avgRir <= 0.5)))
  ) {
    const canReduceSet = info.plannedSets >= 3;
    const suggestedSets = canReduceSet ? info.plannedSets - 1 : info.plannedSets;
    const deloadWeight =
      workingWeight > 0
        ? roundToPracticalLoad(workingWeight * (performanceDropped ? 0.95 : 1), info.equipment)
        : 0;
    const targetReps = Math.min(info.repsMax, Math.max(info.repsMin, latest.medianReps));
    const fatigueReason = highWeeklyVolume
      ? `${subgroupLabel} acumula ${subGroupWeeklySets} series semanales (máx. ref. ${mrvWeeklySets}) con fatiga alta.`
      : 'Encadenaste sesiones al límite (RIR 0) con caída de rendimiento.';

    return {
      actionType: 'reduce_fatigue',
      badgeLabel: canReduceSet ? `Descargar (-1 serie)` : 'Descargar (-5%)',
      suggestedWeightKg: workingWeight > 0 ? deloadWeight : 0,
      suggestedReps: targetReps,
      suggestedSets,
      rationale: `${fatigueReason} ${
        canReduceSet
          ? `Baja a ${suggestedSets} series`
          : `Ajusta a ${deloadWeight} kg`
      } para disipar fatiga y recuperar RIR ${Math.max(1, info.targetRir)}.`,
      lastWeightKg: workingWeight,
      lastReps: latest.medianReps,
      lastAvgRir: latest.avgRir,
    };
  }

  // 3. Increase Weight: hit upper rep limit in majority of sets with RIR >= 1
  if (hitUpperLimitMajority && noTechnicalFailure) {
    const inc = getPracticalIncrementKg(info.equipment, info.movementPattern, workingWeight);
    const nextWeight =
      info.trackingMode === 'bodyweight_reps' && workingWeight === 0
        ? inc
        : Math.round((workingWeight + inc) * 100) / 100;

    return {
      actionType: 'increase_weight',
      badgeLabel: `Subir carga (+${inc} kg)`,
      suggestedWeightKg: nextWeight,
      suggestedReps: info.repsMin,
      suggestedSets: info.plannedSets,
      incrementKg: inc,
      rationale: `Completaste ${setsAtMaxReps}/${workingSets.length} series en ${info.repsMax} reps con ${workingWeight} kg${
        latest.avgRir !== null ? ` (RIR ${latest.avgRir})` : ''
      }. Sube +${inc} kg y reinicia en ${info.repsMin} reps.`,
      lastWeightKg: workingWeight,
      lastReps: latest.medianReps,
      lastAvgRir: latest.avgRir,
    };
  }

  // 4. Consolidate: below repsMin OR hit repsMax but grinding at RIR 0
  if (failedMinMajority || !metMinMajority || setsAtZeroRir >= majorityThreshold || !noTechnicalFailure) {
    const targetReps = failedMinMajority
      ? info.repsMin
      : Math.min(info.repsMax, Math.max(info.repsMin, latest.medianReps));

    const reasonDetail = failedMinMajority
      ? `La última sesión quedó debajo del mínimo (${latest.medianReps} vs ${info.repsMin} reps).`
      : `Última sesión al fallo (RIR ${latest.avgRir ?? 0}).`;

    return {
      actionType: 'consolidate',
      badgeLabel: 'Consolidar técnica',
      suggestedWeightKg: workingWeight,
      suggestedReps: targetReps,
      suggestedSets: info.plannedSets,
      rationale: `${reasonDetail} Mantén ${workingWeight} kg buscando ${targetReps} reps limpias con RIR ≥ 1 antes de subir carga.`,
      lastWeightKg: workingWeight,
      lastReps: latest.medianReps,
      lastAvgRir: latest.avgRir,
    };
  }

  // 5. Increase Reps: inside [repsMin, repsMax) with RIR >= 1
  const nextReps = Math.min(info.repsMax, Math.max(info.repsMin, latest.medianReps + 1));
  const repDelta = Math.max(1, nextReps - latest.medianReps);

  return {
    actionType: 'increase_reps',
    badgeLabel: `+${repDelta} rep objetivo`,
    suggestedWeightKg: workingWeight,
    suggestedReps: nextReps,
    suggestedSets: info.plannedSets,
    rationale: `Buen margen con ${workingWeight} kg (${latest.medianReps} reps${
      latest.avgRir !== null ? ` · RIR ${latest.avgRir}` : ''
    }). Mantén la carga e intenta ${nextReps} reps rumbo al techo de ${info.repsMax}.`,
    lastWeightKg: workingWeight,
    lastReps: latest.medianReps,
    lastAvgRir: latest.avgRir,
  };
}
