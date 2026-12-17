/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Motor Determinista de Progresión y Autorregulación (v1.4.1)
 *
 * 0 tokens de IA. Cálculo puro e instantáneo sobre `executedWorkoutsHistory` y
 * `workoutHistory` evaluando por Top Set, rango real [repMin, repMax], soporte
 * para distance_time y metas individuales por serie (`perSetTargets[]`).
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

export type ProgressionUnitLabel = 'reps' | 's' | 'm';

export interface PerSetProgressionTarget {
  setIndex: number;
  setNumber: number;
  suggestedWeightKg: number | null;
  suggestedReps: number;
  targetRir: number;
}

export interface ProgressionExerciseInput {
  exerciseId: string;
  exerciseName?: string;
  muscleGroup?: MuscleGroup | string;
  equipment?: EquipmentRequired | string;
  movementPattern?: string;
  trackingMode?: ExerciseTrackingMode;
  sets: number;
  repsMin?: number;
  repsMax?: number;
  repRange?: string;
  targetRir?: number;
  targetWeightKg?: number;
  notes?: string;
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
  repMin: number;
  repMax: number;
  topSetWeightKg?: number | null;
  topSetReps?: number | null;
  lastTotalReps?: number | null;
  targetTotalReps?: number | null;
  isDistanceTime?: boolean;
  unitLabel?: ProgressionUnitLabel;
  perSetTargets: PerSetProgressionTarget[];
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
  topSet: NormalizedSessionSet;
  workingWeightKg: number;
  totalReps: number;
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

function detectDistanceTimeUnit(
  trackingMode: ExerciseTrackingMode,
  exerciseName: string,
  repRange?: string,
  notes?: string
): ProgressionUnitLabel {
  if (trackingMode !== 'distance_time') return 'reps';

  const rawRange = String(repRange || '').toLowerCase();
  if (/\d\s*m\b/.test(rawRange) && !/\d\s*min\b/.test(rawRange)) {
    return 'm';
  }
  if (/\d\s*(s|seg)\b/.test(rawRange)) {
    return 's';
  }

  const combined = normalizeName(`${exerciseName} ${notes || ''}`);
  if (/\b(metro|metros|paseo|granjero|farmer|trineo|sled|carry|sprint|distancia)\b/.test(combined)) {
    return 'm';
  }
  return 's';
}

function parseRepRangeNumbers(
  repRange?: string,
  explicitMin?: number,
  explicitMax?: number,
  defaultMin = 8,
  defaultMax = 12
): { repsMin: number; repsMax: number } {
  const hasValidMin = typeof explicitMin === 'number' && Number.isFinite(explicitMin) && explicitMin > 0;
  const hasValidMax = typeof explicitMax === 'number' && Number.isFinite(explicitMax) && explicitMax > 0;

  if (hasValidMin && hasValidMax) {
    const minVal = Math.max(1, Math.round(explicitMin));
    const maxVal = Math.max(minVal, Math.round(explicitMax));
    return { repsMin: minVal, repsMax: maxVal };
  }

  if (repRange && typeof repRange === 'string') {
    const matches = repRange.match(/\d+/g);
    if (matches && matches.length >= 2) {
      const a = Math.max(1, parseInt(matches[0], 10));
      const b = Math.max(a, parseInt(matches[1], 10));
      return { repsMin: a, repsMax: b };
    }
    if (matches && matches.length === 1) {
      const val = Math.max(1, parseInt(matches[0], 10));
      return { repsMin: val, repsMax: val };
    }
  }

  const fallbackMin = hasValidMin ? Math.max(1, Math.round(explicitMin!)) : defaultMin;
  const fallbackMax = hasValidMax
    ? Math.max(fallbackMin, Math.round(explicitMax!))
    : Math.max(fallbackMin, defaultMax);
  return { repsMin: fallbackMin, repsMax: fallbackMax };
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
  unitLabel: ProgressionUnitLabel;
  plannedSets: number;
  repsMin: number;
  repsMax: number;
  targetRir: number;
  targetWeightKg: number;
} {
  const catalog = getExerciseById(ex.exerciseId);
  const rawRepRange = (ex as { repRange?: string }).repRange;
  const rawNotes = (ex as { notes?: string }).notes;

  if (isLiveExerciseSession(ex)) {
    const firstSet = ex.sets[0];
    const name = catalog?.name || ex.exerciseName || ex.exerciseId;
    const equipment = String(ex.equipment || catalog?.equipment || 'barra');
    const trackingMode: ExerciseTrackingMode =
      ex.trackingMode ||
      catalog?.trackingMode ||
      (equipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps');
    const unitLabel = detectDistanceTimeUnit(trackingMode, name, rawRepRange, rawNotes || ex.cue);

    const mins = ex.sets
      .map(s => s.targetRepsMin)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const maxs = ex.sets
      .map(s => s.targetRepsMax)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

    const defaultMin = trackingMode === 'distance_time' ? (unitLabel === 'm' ? 20 : 30) : 8;
    const defaultMax = trackingMode === 'distance_time' ? (unitLabel === 'm' ? 40 : 45) : 12;

    const { repsMin, repsMax } = parseRepRangeNumbers(
      rawRepRange,
      mins.length > 0 ? Math.min(...mins) : undefined,
      maxs.length > 0 ? Math.max(...maxs) : undefined,
      defaultMin,
      defaultMax
    );

    const plannedWeight =
      ex.sets.find(s => s.weightKg > 0)?.weightKg ??
      (firstSet?.weightKg && firstSet.weightKg > 0 ? firstSet.weightKg : 0);

    return {
      exerciseId: ex.exerciseId,
      exerciseName: name,
      subgroup: normalizeMuscleSubgroup(ex.muscleGroup || catalog?.muscleGroup, name),
      equipment,
      movementPattern: String(ex.movementPattern || catalog?.movementPattern || 'compuesto'),
      trackingMode,
      unitLabel,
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
  const unitLabel = detectDistanceTimeUnit(trackingMode, name, rawRepRange, rawNotes);

  const defaultMin = trackingMode === 'distance_time' ? (unitLabel === 'm' ? 20 : 30) : 8;
  const defaultMax = trackingMode === 'distance_time' ? (unitLabel === 'm' ? 40 : 45) : 12;

  const { repsMin, repsMax } = parseRepRangeNumbers(
    rawRepRange,
    ex.repsMin,
    ex.repsMax,
    defaultMin,
    defaultMax
  );

  return {
    exerciseId: ex.exerciseId,
    exerciseName: name,
    subgroup: normalizeMuscleSubgroup(ex.muscleGroup || catalog?.muscleGroup, name),
    equipment,
    movementPattern: String(
      (ex as ProgressionExerciseInput).movementPattern || catalog?.movementPattern || 'compuesto'
    ),
    trackingMode,
    unitLabel,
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

function getStepForRange(
  trackingMode: ExerciseTrackingMode,
  repsMin: number,
  repsMax: number
): number {
  if (trackingMode !== 'distance_time') return 1;
  const span = Math.max(0, repsMax - repsMin);
  if (span >= 10) {
    return Math.min(5, Math.max(1, Math.round(span / 4)));
  }
  return 1;
}

function formatUnitValue(
  reps: number,
  isDistanceTime: boolean,
  unitLabel: ProgressionUnitLabel
): string {
  return isDistanceTime ? `${reps}${unitLabel}` : `${reps} reps`;
}

function computeSetPerformanceScore(set: NormalizedSessionSet): number {
  if (set.weightKg > 0) {
    return set.weightKg * (1 + set.reps / 30);
  }
  return set.reps;
}

function pickTopSet(sets: NormalizedSessionSet[]): NormalizedSessionSet {
  return sets.reduce((best, curr) => {
    const bestScore = computeSetPerformanceScore(best);
    const currScore = computeSetPerformanceScore(curr);
    if (currScore > bestScore + 0.001) return curr;
    if (Math.abs(currScore - bestScore) <= 0.001) {
      if (curr.weightKg > best.weightKg) return curr;
      if (curr.weightKg === best.weightKg && curr.reps > best.reps) return curr;
      if (curr.weightKg === best.weightKg && curr.reps === best.reps && curr.setNumber < best.setNumber) {
        return curr;
      }
    }
    return best;
  }, sets[0]);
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

      const nonWarmup = (exSnap.sets || [])
        .filter(s => s.completed && s.type !== 'warmup' && s.reps > 0 && s.weightKg >= 0)
        .sort((a, b) => a.setNumber - b.setNumber);

      const primaryWorking = nonWarmup.filter(s => s.type !== 'dropset');
      const working = primaryWorking.length > 0 ? primaryWorking : nonWarmup;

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
    const primary = records.filter(r => r.setType !== 'dropset');
    const source = primary.length > 0 ? primary : records;
    const sorted = [...source].sort((a, b) => {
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
    const repsArr = [...entry.sets.map(s => s.reps)].sort((a, b) => a - b);
    const rirs = entry.sets.map(s => s.rir).filter((r): r is number => r !== null);
    const topSet = pickTopSet(entry.sets);
    const totalReps = entry.sets.reduce((sum, s) => sum + s.reps, 0);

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
      topSet,
      workingWeightKg: topSet.weightKg,
      totalReps,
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

function buildPerSetTargets(
  count: number,
  repsPerSet: number[],
  weightKg: number | null,
  targetRir: number
): PerSetProgressionTarget[] {
  const targets: PerSetProgressionTarget[] = [];
  for (let i = 0; i < count; i++) {
    targets.push({
      setIndex: i,
      setNumber: i + 1,
      suggestedWeightKg: weightKg,
      suggestedReps: repsPerSet[i] ?? repsPerSet[repsPerSet.length - 1] ?? 1,
      targetRir,
    });
  }
  return targets;
}

export { evaluateDeloadNeed, type DeloadEvaluationResult } from './mesocycleService';

export interface ProgressionOptions {
  isDeloadWeek?: boolean;
}

/**
 * Pure deterministic progression and autoregulation engine.
 */
export function computeExerciseNextTarget(
  exercise: PlannedExerciseConfig | LiveExerciseSession | ProgressionExerciseInput,
  recentLogs: ExecutedWorkout[] | ProgressionRecentLogsInput,
  subGroupWeeklySets: number = 0,
  options?: ProgressionOptions
): ProgressionRecommendation {
  const info = resolveExerciseInput(exercise);
  const sessions = extractRecentSessions(info.exerciseId, info.exerciseName, recentLogs);
  const subgroupMeta = MUSCLE_SUBGROUP_META[info.subgroup];
  const subgroupLabel = formatMuscleSubgroupLabel(info.subgroup, info.exerciseName);
  const mrvWeeklySets = subgroupMeta?.recommendedMaxWeeklySets ?? 16;
  const isDistanceTime = info.trackingMode === 'distance_time';
  const unitLabel = info.unitLabel;
  const step = getStepForRange(info.trackingMode, info.repsMin, info.repsMax);

  // 0. Modo Descarga Temporal Activo: mantener carga y técnica con ~35% menos series a RIR 2-3
  if (options?.isDeloadWeek) {
    const latestSession = sessions[0];
    const refWeight =
      latestSession && latestSession.workingWeightKg > 0
        ? latestSession.workingWeightKg
        : info.targetWeightKg > 0
          ? info.targetWeightKg
          : null;
    const deloadSets =
      info.plannedSets >= 2
        ? Math.max(1, Math.min(info.plannedSets - 1, Math.round(info.plannedSets * 0.65)))
        : 1;
    const deloadRir = 3;
    const perSetReps: number[] = [];
    for (let i = 0; i < deloadSets; i++) {
      const refSet = latestSession?.sets[i] ?? latestSession?.sets[latestSession.sets.length - 1];
      const baseReps = refSet ? refSet.reps : info.repsMin;
      perSetReps.push(Math.min(info.repsMax, Math.max(info.repsMin, baseReps)));
    }
    const perSetTargets = buildPerSetTargets(deloadSets, perSetReps, refWeight, deloadRir);
    const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
    const topTargetReps = perSetTargets[0]?.suggestedReps ?? info.repsMin;

    return {
      actionType: 'reduce_fatigue',
      badgeLabel: `Descarga · ${deloadSets} series · RIR 2-3`,
      suggestedWeightKg: refWeight,
      suggestedReps: topTargetReps,
      suggestedSets: deloadSets,
      rationale: `Semana de descarga activa (-35% volumen): mantén ${
        refWeight ? `${refWeight} kg` : 'la carga técnica'
      } en ${deloadSets} de ${info.plannedSets} series dejando 2–3 repeticiones en recámara (RIR 2–3) sin alterar tu rutina base.`,
      lastWeightKg: latestSession?.workingWeightKg ?? null,
      lastReps: latestSession?.topSet.reps ?? null,
      lastAvgRir: latestSession?.avgRir ?? null,
      repMin: info.repsMin,
      repMax: info.repsMax,
      topSetWeightKg: latestSession?.topSet.weightKg ?? null,
      topSetReps: latestSession?.topSet.reps ?? null,
      lastTotalReps: latestSession?.totalReps ?? null,
      targetTotalReps,
      isDistanceTime,
      unitLabel,
      perSetTargets,
    };
  }

  // 1. Baseline: no prior completed sessions
  if (sessions.length === 0) {
    const baseWeight = info.targetWeightKg > 0 ? info.targetWeightKg : null;
    const baseRir = Math.min(3, Math.max(2, info.targetRir));
    const perSetTargets = buildPerSetTargets(
      info.plannedSets,
      Array(info.plannedSets).fill(info.repsMin),
      baseWeight,
      baseRir
    );
    const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
    const minStr = formatUnitValue(info.repsMin, isDistanceTime, unitLabel);
    const maxStr = isDistanceTime ? `${info.repsMax}${unitLabel}` : `${info.repsMax} reps`;

    return {
      actionType: 'baseline',
      badgeLabel: 'Línea base · RIR 2-3',
      suggestedWeightKg: baseWeight,
      suggestedReps: info.repsMin,
      suggestedSets: info.plannedSets,
      rationale: baseWeight
        ? `Sin registros previos para ${info.exerciseName}. Inicia con ${baseWeight} kg a ${minStr} dejando 2–3 en recámara (RIR 2-3) para calibrar tu base.`
        : `Primera sesión en ${info.exerciseName}. Elige una carga controlada dentro de ${info.repsMin}–${maxStr} a RIR 2–3 para establecer tu referencia.`,
      lastWeightKg: null,
      lastReps: null,
      lastAvgRir: null,
      repMin: info.repsMin,
      repMax: info.repsMax,
      topSetWeightKg: null,
      topSetReps: null,
      lastTotalReps: null,
      targetTotalReps,
      isDistanceTime,
      unitLabel,
      perSetTargets,
    };
  }

  const latest = sessions[0];
  const prev = sessions[1];
  const workingSets = latest.sets;
  const workingWeight = latest.workingWeightKg;
  const topSet = latest.topSet;

  const majorityThreshold = Math.max(1, Math.ceil(workingSets.length / 2));
  const setsBelowMinReps = workingSets.filter(s => s.reps < info.repsMin).length;
  const allSetsAtMax = workingSets.length > 0 && workingSets.every(s => s.reps >= info.repsMax);
  const noTechnicalFailure = latest.avgRir === null || latest.avgRir >= 1;

  const prevSetsBelowMin = prev
    ? prev.sets.filter(s => s.reps < info.repsMin).length
    : 0;
  const prevMajorityThreshold = prev
    ? Math.max(1, Math.ceil(prev.sets.length / 2))
    : 1;

  const twoSessionsBelowMin =
    Boolean(prev) &&
    setsBelowMinReps >= majorityThreshold &&
    prevSetsBelowMin >= prevMajorityThreshold;

  const prevChainedRirZero =
    Boolean(prev) &&
    latest.avgRir !== null &&
    latest.avgRir <= 0.5 &&
    prev!.avgRir !== null &&
    prev!.avgRir <= 0.5;

  const topSetDropped =
    Boolean(prev) &&
    (topSet.weightKg < prev!.topSet.weightKg ||
      (topSet.weightKg === prev!.topSet.weightKg && topSet.reps < prev!.topSet.reps));

  const highWeeklyVolume = subGroupWeeklySets > mrvWeeklySets;

  // 2. Fatigue dissipation / Deload trigger (never triggered by normal inter-set drop-off)
  if (
    (prevChainedRirZero && (topSetDropped || twoSessionsBelowMin)) ||
    (highWeeklyVolume &&
      (topSetDropped ||
        twoSessionsBelowMin ||
        (latest.avgRir !== null && latest.avgRir <= 0.5 && topSet.reps < info.repsMax)))
  ) {
    const canReduceSet = info.plannedSets >= 3;
    const suggestedSets = canReduceSet ? info.plannedSets - 1 : info.plannedSets;
    const deloadWeight =
      workingWeight > 0
        ? roundToPracticalLoad(workingWeight * (topSetDropped ? 0.95 : 1), info.equipment)
        : 0;
    const deloadRir = Math.max(2, info.targetRir);

    const perSetReps: number[] = [];
    for (let i = 0; i < suggestedSets; i++) {
      const refSet = workingSets[i] ?? workingSets[workingSets.length - 1];
      const clamped = Math.min(info.repsMax, Math.max(info.repsMin, refSet.reps));
      perSetReps.push(clamped);
    }

    const finalWeight = workingWeight > 0 ? deloadWeight : 0;
    const perSetTargets = buildPerSetTargets(suggestedSets, perSetReps, finalWeight, deloadRir);
    const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
    const topTargetReps = perSetTargets[0]?.suggestedReps ?? info.repsMin;

    const fatigueReason = highWeeklyVolume
      ? `${subgroupLabel} acumula ${subGroupWeeklySets} series semanales (máx. ref. ${mrvWeeklySets}) con fatiga alta.`
      : 'Encadenaste sesiones al límite (RIR 0) con caída en tu Top Set.';

    return {
      actionType: 'reduce_fatigue',
      badgeLabel: canReduceSet ? 'Descargar (-1 serie)' : 'Descargar (-5%)',
      suggestedWeightKg: finalWeight,
      suggestedReps: topTargetReps,
      suggestedSets,
      rationale: `${fatigueReason} ${
        canReduceSet ? `Baja a ${suggestedSets} series` : `Ajusta a ${deloadWeight} kg`
      } para disipar fatiga y recuperar RIR ${deloadRir}.`,
      lastWeightKg: workingWeight,
      lastReps: topSet.reps,
      lastAvgRir: latest.avgRir,
      repMin: info.repsMin,
      repMax: info.repsMax,
      topSetWeightKg: topSet.weightKg,
      topSetReps: topSet.reps,
      lastTotalReps: latest.totalReps,
      targetTotalReps,
      isDistanceTime,
      unitLabel,
      perSetTargets,
    };
  }

  // 3. Increase Weight: ALL effective working sets reached >= repMax with RIR >= 1
  if (allSetsAtMax && noTechnicalFailure) {
    const inc = getPracticalIncrementKg(info.equipment, info.movementPattern, workingWeight);
    const nextWeight =
      workingWeight === 0
        ? inc
        : Math.round((workingWeight + inc) * 100) / 100;

    const perSetTargets = buildPerSetTargets(
      info.plannedSets,
      Array(info.plannedSets).fill(info.repsMin),
      nextWeight,
      info.targetRir
    );
    const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
    const maxStr = formatUnitValue(info.repsMax, isDistanceTime, unitLabel);
    const minStr = formatUnitValue(info.repsMin, isDistanceTime, unitLabel);

    return {
      actionType: 'increase_weight',
      badgeLabel: `Subir a ${nextWeight} kg × ${isDistanceTime ? `${info.repsMin}${unitLabel}` : info.repsMin}`,
      suggestedWeightKg: nextWeight,
      suggestedReps: info.repsMin,
      suggestedSets: info.plannedSets,
      incrementKg: inc,
      rationale: `Completaste las ${workingSets.length}/${workingSets.length} series en el techo (${maxStr}) con ${workingWeight} kg${
        latest.avgRir !== null ? ` (RIR ${latest.avgRir})` : ''
      }. Sube +${inc} kg y reinicia todas las series en ${minStr}.`,
      lastWeightKg: workingWeight,
      lastReps: topSet.reps,
      lastAvgRir: latest.avgRir,
      repMin: info.repsMin,
      repMax: info.repsMax,
      topSetWeightKg: topSet.weightKg,
      topSetReps: topSet.reps,
      lastTotalReps: latest.totalReps,
      targetTotalReps,
      isDistanceTime,
      unitLabel,
      perSetTargets,
    };
  }

  // 4. Consolidate: ONLY if all sets hit max at RIR < 1, OR Top Set dropped, OR >=2 sessions below repMin, OR chained RIR <= 0
  if (
    (allSetsAtMax && !noTechnicalFailure) ||
    topSetDropped ||
    twoSessionsBelowMin ||
    prevChainedRirZero
  ) {
    const cleanRir = Math.max(1, info.targetRir);
    const perSetReps: number[] = [];

    for (let i = 0; i < info.plannedSets; i++) {
      const refSet = workingSets[i] ?? workingSets[workingSets.length - 1];
      let nextVal: number;
      if (allSetsAtMax) {
        nextVal = info.repsMax;
      } else if (refSet.reps < info.repsMin) {
        nextVal = Math.min(info.repsMin, refSet.reps + step);
      } else {
        nextVal = Math.min(info.repsMax, refSet.reps);
      }
      if (i === 0 && !allSetsAtMax) {
        nextVal = Math.min(info.repsMax, Math.max(nextVal, Math.min(topSet.reps, info.repsMax)));
      }
      perSetReps.push(nextVal);
    }

    const perSetTargets = buildPerSetTargets(
      info.plannedSets,
      perSetReps,
      workingWeight,
      cleanRir
    );
    const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
    const topTargetReps = perSetTargets[0]?.suggestedReps ?? info.repsMin;

    let reasonDetail = 'Consolida la técnica antes de añadir más carga.';
    if (allSetsAtMax && !noTechnicalFailure) {
      reasonDetail = `Alcanzaste ${formatUnitValue(info.repsMax, isDistanceTime, unitLabel)} en todas las series, pero al fallo (RIR ${latest.avgRir ?? 0}).`;
    } else if (topSetDropped) {
      reasonDetail = `El Top Set cayó frente a la sesión previa (${workingWeight} kg × ${formatUnitValue(topSet.reps, isDistanceTime, unitLabel)}).`;
    } else if (twoSessionsBelowMin) {
      reasonDetail = `Acumulas 2 sesiones seguidas por debajo del mínimo de ${formatUnitValue(info.repsMin, isDistanceTime, unitLabel)}.`;
    } else if (prevChainedRirZero) {
      reasonDetail = `Dos sesiones consecutivas al límite (RIR ${latest.avgRir ?? 0}).`;
    }

    return {
      actionType: 'consolidate',
      badgeLabel: 'Consolidar carga',
      suggestedWeightKg: workingWeight,
      suggestedReps: topTargetReps,
      suggestedSets: info.plannedSets,
      rationale: `${reasonDetail} Mantén ${workingWeight} kg consolidando ${formatUnitValue(topTargetReps, isDistanceTime, unitLabel)} en Top Set con RIR ≥ 1.`,
      lastWeightKg: workingWeight,
      lastReps: topSet.reps,
      lastAvgRir: latest.avgRir,
      repMin: info.repsMin,
      repMax: info.repsMax,
      topSetWeightKg: topSet.weightKg,
      topSetReps: topSet.reps,
      lastTotalReps: latest.totalReps,
      targetTotalReps,
      isDistanceTime,
      unitLabel,
      perSetTargets,
    };
  }

  // 5. Increase Reps / Time / Distance (Double Progression with normal inter-set fatigue)
  const perSetReps: number[] = [];
  for (let i = 0; i < info.plannedSets; i++) {
    const refSet = workingSets[i] ?? workingSets[workingSets.length - 1];
    let targetForSet =
      refSet.reps >= info.repsMax
        ? info.repsMax
        : Math.min(info.repsMax, refSet.reps + step);

    // Never drop S1 below the previous Top Set (capped at repMax) or repMin
    if (i === 0) {
      const topFloor = Math.min(info.repsMax, Math.max(info.repsMin, topSet.reps));
      targetForSet = Math.max(targetForSet, topFloor);
    }

    perSetReps.push(targetForSet);
  }

  const perSetTargets = buildPerSetTargets(
    info.plannedSets,
    perSetReps,
    workingWeight,
    info.targetRir
  );
  const targetTotalReps = perSetTargets.reduce((sum, s) => sum + s.suggestedReps, 0);
  const topTargetReps = perSetTargets[0]?.suggestedReps ?? info.repsMin;
  const totalDelta = targetTotalReps - latest.totalReps;
  const unitName = isDistanceTime ? unitLabel : 'reps';

  const badgeLabel =
    totalDelta > 0
      ? `+${totalDelta} ${unitName} totales (${latest.totalReps}→${targetTotalReps})`
      : `Meta ${formatUnitValue(topTargetReps, isDistanceTime, unitLabel)}`;

  return {
    actionType: 'increase_reps',
    badgeLabel,
    suggestedWeightKg: workingWeight,
    suggestedReps: topTargetReps,
    suggestedSets: info.plannedSets,
    rationale: `Top Set en ${workingWeight} kg × ${formatUnitValue(topSet.reps, isDistanceTime, unitLabel)}${
      latest.avgRir !== null ? ` (RIR ${latest.avgRir})` : ''
    }. Mantén ${workingWeight} kg e intenta llevar el volumen total de ${latest.totalReps} a ${targetTotalReps} ${unitName} rumbo al techo de ${info.repsMax} en todas las series.`,
    lastWeightKg: workingWeight,
    lastReps: topSet.reps,
    lastAvgRir: latest.avgRir,
    repMin: info.repsMin,
    repMax: info.repsMax,
    topSetWeightKg: topSet.weightKg,
    topSetReps: topSet.reps,
    lastTotalReps: latest.totalReps,
    targetTotalReps,
    isDistanceTime,
    unitLabel,
    perSetTargets,
  };
}
