/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.5 — Servicio Determinista de Mesociclos y Volumen Semanal por Bloques
 *
 * Funciones puras (0 tokens de IA) que calculan:
 * - Semana actual del bloque, días restantes y porcentaje de avance temporal.
 * - Matriz de volumen semanal efectivo (S1..Sn) para los 15 subgrupos musculares canónicos,
 *   comparando el promedio semanal del bloque frente al rango hipertrófico recomendado
 *   y marcando rezago vs. exceso.
 * - Progreso global del bloque: sesiones completadas vs. esperadas y tonelaje efectivo por semana.
 *
 * Regla de integridad (v1.3.1): excluye estrictamente sesiones canceladas/abandonadas,
 * en progreso o con 0 series efectivas completadas.
 */

import { getExerciseById } from '../data/exerciseCatalog';
import { AthletePreferences } from '../types/auth';
import {
  ExecutedWorkout,
  MUSCLE_SUBGROUP_META,
  MUSCLE_SUBGROUP_ORDER,
  Mesocycle,
  MesocycleBlockDurationWeeks,
  MesocycleGoal,
  MesocycleStatus,
  MuscleSubgroup,
  WorkoutRoutine,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { getLocalDateString, getTodayLocalDateString, shiftDate } from './dateUtils';
import { canonicalizeExercise } from './workoutAnalyticsService';

export const MESOCYCLE_GOAL_LABELS: Record<MesocycleGoal, string> = {
  hypertrophy: 'Hipertrofia',
  strength: 'Fuerza',
  cut_maintenance: 'Definición / Mant.',
  recomp: 'Recomposición',
};

export const MESOCYCLE_STATUS_LABELS: Record<MesocycleStatus, string> = {
  active: 'Activo',
  paused: 'Pausado',
  completed: 'Completado',
};

export const MESOCYCLE_DURATION_OPTIONS: readonly MesocycleBlockDurationWeeks[] = [4, 5, 6, 8];

export interface MesocycleWeekBucket {
  weekIndex: number; // 1..durationWeeks
  label: string; // 'S1', 'S2', ...
  weekStart: string; // YYYY-MM-DD
  weekEnd: string; // YYYY-MM-DD
  completedSessions: number;
  expectedSessions: number;
  effectiveSets: number;
  effectiveTonnageKg: number;
  averageRir: number | null;
  subgroupSets: Record<MuscleSubgroup, number>;
}

export type SubgroupVolumeStatus = 'lag' | 'optimal' | 'excess' | 'unstarted';

export interface MesocycleSubgroupVolumeRow {
  subgroup: MuscleSubgroup;
  label: string;
  shortLabel: string;
  macroRegion: (typeof MUSCLE_SUBGROUP_META)[MuscleSubgroup]['macroRegion'];
  macroRegionLabel: string;
  macroFilter: (typeof MUSCLE_SUBGROUP_META)[MuscleSubgroup]['macroFilter'];
  weeklySets: number[]; // length === durationWeeks (S1..Sn)
  totalSets: number;
  avgWeeklySets: number;
  targetMinWeeklySets: number;
  targetMaxWeeklySets: number;
  status: SubgroupVolumeStatus;
}

export interface MesocycleBlockProgress {
  mesocycle: Mesocycle;
  startDate: string;
  endDate: string;
  referenceDate: string;
  currentWeek: number; // 1..durationWeeks
  elapsedWeeksForAverage: number; // 1..durationWeeks
  daysElapsed: number;
  totalDays: number;
  daysRemaining: number;
  timeProgressPct: number;
  isBeforeStart: boolean;
  isCompletedByDate: boolean;
  expectedSessionsPerWeek: number;
  totalCompletedSessions: number;
  totalExpectedSessions: number;
  adherencePct: number;
  totalEffectiveSets: number;
  totalTonnageKg: number;
  weeklyBuckets: MesocycleWeekBucket[];
  subgroupRows: MesocycleSubgroupVolumeRow[];
  laggingCount: number;
  optimalCount: number;
  excessCount: number;
}

function createEmptySubgroupMap(): Record<MuscleSubgroup, number> {
  const map = {} as Record<MuscleSubgroup, number>;
  for (const sg of MUSCLE_SUBGROUP_ORDER) {
    map[sg] = 0;
  }
  return map;
}

function parseYmdToNoonMs(ymd: string): number {
  const clean = getLocalDateString(ymd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return NaN;
  const [y, m, d] = clean.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

function diffDaysInclusive(startYmd: string, endYmd: string): number {
  const startMs = parseYmdToNoonMs(startYmd);
  const endMs = parseYmdToNoonMs(endYmd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.round((endMs - startMs) / (24 * 60 * 60 * 1000));
}

export function getEffectiveCompletedSetsCount(workout: ExecutedWorkout): number {
  if (Array.isArray(workout.exercisesSnapshot) && workout.exercisesSnapshot.length > 0) {
    let count = 0;
    for (const ex of workout.exercisesSnapshot) {
      if (!Array.isArray(ex.sets)) continue;
      for (const s of ex.sets) {
        if (s.completed && s.type !== 'warmup') {
          count += 1;
        }
      }
    }
    return count;
  }
  return Number.isFinite(workout.totalCompletedSets) ? Math.max(0, workout.totalCompletedSets) : 0;
}

/**
 * Excluye estrictamente entrenamientos cancelados/abandonados, en progreso
 * o sin series efectivas completadas.
 */
export function filterValidCompletedWorkouts(workoutLogs: ExecutedWorkout[]): ExecutedWorkout[] {
  return (workoutLogs || []).filter(w => {
    if (!w || w.status !== 'completed') return false;
    return getEffectiveCompletedSetsCount(w) > 0;
  });
}

export function resolveExpectedSessionsPerWeek(
  linkedRoutine?: WorkoutRoutine | null,
  preferences?: AthletePreferences | null
): number {
  if (linkedRoutine) {
    const activeDays = (linkedRoutine.days || []).filter(d => !d.isRestDay).length;
    if (activeDays > 0) return activeDays;
    if (Number.isFinite(linkedRoutine.frequencyDays) && linkedRoutine.frequencyDays > 0) {
      return Math.min(7, Math.max(1, Math.round(linkedRoutine.frequencyDays)));
    }
  }
  if (preferences && Number.isFinite(preferences.trainingDaysPerWeek) && preferences.trainingDaysPerWeek > 0) {
    return Math.min(7, Math.max(1, Math.round(preferences.trainingDaysPerWeek)));
  }
  return 4;
}

export function computeMesocycleProgress(
  mesocycle: Mesocycle,
  workoutLogs: ExecutedWorkout[],
  options?: {
    linkedRoutine?: WorkoutRoutine | null;
    preferences?: AthletePreferences | null;
    referenceDate?: string;
  }
): MesocycleBlockProgress {
  const startDate = getLocalDateString(mesocycle.startDate) || getTodayLocalDateString();
  const durationWeeks = mesocycle.durationWeeks;
  const totalDays = durationWeeks * 7;
  const endDate = shiftDate(startDate, totalDays - 1);
  const referenceDate = getLocalDateString(options?.referenceDate) || getTodayLocalDateString();

  const rawDayOffset = diffDaysInclusive(startDate, referenceDate);
  const isBeforeStart = rawDayOffset < 0;
  const isCompletedByDate = rawDayOffset >= totalDays;

  const daysElapsed = isBeforeStart
    ? 0
    : Math.min(totalDays, rawDayOffset + 1);
  const daysRemaining = isBeforeStart
    ? totalDays
    : Math.max(0, totalDays - daysElapsed);

  const currentWeek = isBeforeStart
    ? 1
    : Math.min(durationWeeks, Math.max(1, Math.floor(rawDayOffset / 7) + 1));

  const timeProgressPct = Math.min(
    100,
    Math.max(0, Math.round((daysElapsed / Math.max(1, totalDays)) * 100))
  );

  const expectedSessionsPerWeek = resolveExpectedSessionsPerWeek(
    options?.linkedRoutine,
    options?.preferences
  );

  const weeklyBuckets: MesocycleWeekBucket[] = [];
  const rirAccumulators: Array<{ sum: number; count: number }> = [];

  for (let w = 0; w < durationWeeks; w += 1) {
    const weekStart = shiftDate(startDate, w * 7);
    const weekEnd = shiftDate(weekStart, 6);
    weeklyBuckets.push({
      weekIndex: w + 1,
      label: `S${w + 1}`,
      weekStart,
      weekEnd,
      completedSessions: 0,
      expectedSessions: expectedSessionsPerWeek,
      effectiveSets: 0,
      effectiveTonnageKg: 0,
      averageRir: null,
      subgroupSets: createEmptySubgroupMap(),
    });
    rirAccumulators.push({ sum: 0, count: 0 });
  }

  const validWorkouts = filterValidCompletedWorkouts(workoutLogs);

  for (const workout of validWorkouts) {
    const workoutDate = getLocalDateString(workout.completedAt || workout.startedAt);
    if (!workoutDate || workoutDate < startDate || workoutDate > endDate) {
      continue;
    }

    const offsetFromStart = diffDaysInclusive(startDate, workoutDate);
    if (offsetFromStart < 0 || offsetFromStart >= totalDays) continue;

    const weekIdx = Math.min(durationWeeks - 1, Math.max(0, Math.floor(offsetFromStart / 7)));
    const bucket = weeklyBuckets[weekIdx];
    const rirAcc = rirAccumulators[weekIdx];

    bucket.completedSessions += 1;

    let sessionEffectiveSets = 0;
    let sessionTonnage = 0;

    if (Array.isArray(workout.exercisesSnapshot) && workout.exercisesSnapshot.length > 0) {
      for (const ex of workout.exercisesSnapshot) {
        const subgroup = normalizeMuscleSubgroup(ex.muscleGroup, ex.exerciseName);
        if (!Array.isArray(ex.sets)) continue;
        for (const s of ex.sets) {
          if (!s.completed || s.type === 'warmup') continue;
          sessionEffectiveSets += 1;
          bucket.subgroupSets[subgroup] = (bucket.subgroupSets[subgroup] || 0) + 1;

          const weight = Number(s.weightKg) || 0;
          const reps = Number(s.reps) || 0;
          if (weight > 0 && reps > 0) {
            sessionTonnage += weight * reps;
          }
          if (typeof s.rir === 'number' && Number.isFinite(s.rir)) {
            rirAcc.sum += s.rir;
            rirAcc.count += 1;
          }
        }
      }
    } else {
      sessionEffectiveSets = Number.isFinite(workout.totalCompletedSets)
        ? Math.max(0, workout.totalCompletedSets)
        : 0;
      sessionTonnage = Number.isFinite(workout.totalTonnageKg)
        ? Math.max(0, workout.totalTonnageKg)
        : 0;
      if (typeof workout.averageRir === 'number' && Number.isFinite(workout.averageRir)) {
        rirAcc.sum += workout.averageRir;
        rirAcc.count += 1;
      }
    }

    bucket.effectiveSets += sessionEffectiveSets;
    bucket.effectiveTonnageKg += Math.round(
      sessionTonnage > 0 ? sessionTonnage : workout.totalTonnageKg || 0
    );
  }

  for (let w = 0; w < durationWeeks; w += 1) {
    const acc = rirAccumulators[w];
    weeklyBuckets[w].averageRir =
      acc.count > 0 ? Number((acc.sum / acc.count).toFixed(1)) : null;
  }

  // Semanas consideradas para promedio semanal:
  // Si el bloque ya completó todas sus semanas o su status es 'completed', usar durationWeeks;
  // si está en curso, usar las semanas transcurridas hasta la semana actual (o la última con datos).
  const lastWeekWithData = weeklyBuckets.reduce(
    (maxIdx, b, idx) => (b.completedSessions > 0 ? idx + 1 : maxIdx),
    0
  );
  const elapsedWeeksForAverage =
    mesocycle.status === 'completed' || isCompletedByDate
      ? durationWeeks
      : isBeforeStart
        ? Math.max(1, lastWeekWithData || 1)
        : Math.max(currentWeek, lastWeekWithData || 1);

  let laggingCount = 0;
  let optimalCount = 0;
  let excessCount = 0;

  const subgroupRows: MesocycleSubgroupVolumeRow[] = MUSCLE_SUBGROUP_ORDER.map(subgroup => {
    const meta = MUSCLE_SUBGROUP_META[subgroup];
    const weeklySets = weeklyBuckets.map(b => b.subgroupSets[subgroup] || 0);
    const totalSets = weeklySets.reduce((sum, val) => sum + val, 0);
    const avgWeeklySets = Number((totalSets / Math.max(1, elapsedWeeksForAverage)).toFixed(1));

    let status: SubgroupVolumeStatus = 'unstarted';
    if (totalSets === 0) {
      status = isBeforeStart ? 'unstarted' : 'lag';
    } else if (avgWeeklySets < meta.recommendedMinWeeklySets) {
      status = 'lag';
    } else if (avgWeeklySets > meta.recommendedMaxWeeklySets) {
      status = 'excess';
    } else {
      status = 'optimal';
    }

    if (status === 'lag') laggingCount += 1;
    else if (status === 'optimal') optimalCount += 1;
    else if (status === 'excess') excessCount += 1;

    return {
      subgroup,
      label: meta.label,
      shortLabel: meta.shortLabel,
      macroRegion: meta.macroRegion,
      macroRegionLabel: meta.macroRegionLabel,
      macroFilter: meta.macroFilter,
      weeklySets,
      totalSets,
      avgWeeklySets,
      targetMinWeeklySets: meta.recommendedMinWeeklySets,
      targetMaxWeeklySets: meta.recommendedMaxWeeklySets,
      status,
    };
  });

  const totalCompletedSessions = weeklyBuckets.reduce((acc, b) => acc + b.completedSessions, 0);
  const totalExpectedSessions = durationWeeks * expectedSessionsPerWeek;
  const elapsedExpectedSessions = isBeforeStart
    ? 0
    : Math.max(1, elapsedWeeksForAverage * expectedSessionsPerWeek);
  const adherenceDenominator =
    mesocycle.status === 'completed' || isCompletedByDate
      ? totalExpectedSessions
      : elapsedExpectedSessions;

  const adherencePct =
    adherenceDenominator > 0
      ? Math.min(100, Math.round((totalCompletedSessions / adherenceDenominator) * 100))
      : 0;

  const totalEffectiveSets = weeklyBuckets.reduce((acc, b) => acc + b.effectiveSets, 0);
  const totalTonnageKg = weeklyBuckets.reduce((acc, b) => acc + b.effectiveTonnageKg, 0);

  return {
    mesocycle,
    startDate,
    endDate,
    referenceDate,
    currentWeek,
    elapsedWeeksForAverage,
    daysElapsed,
    totalDays,
    daysRemaining,
    timeProgressPct,
    isBeforeStart,
    isCompletedByDate,
    expectedSessionsPerWeek,
    totalCompletedSessions,
    totalExpectedSessions,
    adherencePct,
    totalEffectiveSets,
    totalTonnageKg,
    weeklyBuckets,
    subgroupRows,
    laggingCount,
    optimalCount,
    excessCount,
  };
}

// =========================================================================
// VigorCore v1.5 Bloque 2 — Detección Determinista de Semana de Descarga
// =========================================================================

export type DeloadConfidence = 'low' | 'medium' | 'high';

export interface DeloadEvaluationResult {
  shouldDeload: boolean;
  confidence: DeloadConfidence;
  reasonSummary: string;
  affectedExercises: string[];
  suggestedVolumeReductionPct: number;
  signals: {
    topSetDropsCount: number;
    consecutiveRirZeroSessions: number;
    isEndOfBlockHighFatigue: boolean;
  };
}

function isCompoundExercise(exerciseId: string, exerciseName: string): boolean {
  const catalog = getExerciseById(exerciseId);
  if (catalog?.movementPattern) {
    return catalog.movementPattern !== 'aislamiento';
  }
  const normalized = String(exerciseName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    /\b(curl|extension de triceps|elevacion lateral|elevaciones laterales|pajaros|apertura|aperturas|gemelo|gemelos|crunch|plancha|abdomen|antebrazo)\b/.test(
      normalized
    )
  ) {
    return false;
  }
  return true;
}

function computeTopSetPerformanceScore(weightKg: number, reps: number): number {
  if (weightKg > 0) {
    return weightKg * (1 + reps / 30);
  }
  return reps;
}

/**
 * Evaluador determinista de necesidad de descarga (0 tokens de IA).
 * Analiza las últimas 2 semanas válidas de entrenamiento (excluyendo estrictamente
 * sesiones canceladas, en progreso o sin series efectivas completadas).
 */
export function evaluateDeloadNeed(
  recentLogs: ExecutedWorkout[],
  activeMesocycle?: Mesocycle | null,
  referenceDate?: string
): DeloadEvaluationResult {
  const validLogs = filterValidCompletedWorkouts(recentLogs);
  if (validLogs.length === 0) {
    return {
      shouldDeload: false,
      confidence: 'low',
      reasonSummary: 'Sin sesiones válidas recientes para evaluar fatiga acumulada.',
      affectedExercises: [],
      suggestedVolumeReductionPct: 0,
      signals: {
        topSetDropsCount: 0,
        consecutiveRirZeroSessions: 0,
        isEndOfBlockHighFatigue: false,
      },
    };
  }

  const refYmd = getLocalDateString(referenceDate) || getTodayLocalDateString();
  const sortedValid = [...validLogs].sort((a, b) => {
    const aMs = Date.parse(a.completedAt || a.startedAt) || 0;
    const bMs = Date.parse(b.completedAt || b.startedAt) || 0;
    return aMs - bMs;
  });

  const latestValidYmd =
    getLocalDateString(
      sortedValid[sortedValid.length - 1].completedAt || sortedValid[sortedValid.length - 1].startedAt
    ) || refYmd;

  // Ventana de 2 semanas válidas (14 días recientes desde la referencia o la última sesión si es reciente)
  const anchorYmd = diffDaysInclusive(latestValidYmd, refYmd) <= 10 ? refYmd : latestValidYmd;
  const twoWeeksAgoYmd = shiftDate(anchorYmd, -13);
  const oneWeekAgoYmd = shiftDate(anchorYmd, -6);

  const recentTwoWeeksLogs = sortedValid.filter(w => {
    const d = getLocalDateString(w.completedAt || w.startedAt);
    return Boolean(d && d >= twoWeeksAgoYmd && d <= anchorYmd);
  });

  // Si en la ventana calendario hay muy pocas sesiones pero hay historial previo cercano,
  // limitar al corte de las últimas 2 semanas calendario válidas disponibles.
  const analysisLogs = recentTwoWeeksLogs.length >= 2 ? recentTwoWeeksLogs : sortedValid.slice(-8);

  // 1) Señal 1: Caída de rendimiento en Top Set en >= 2 ejercicios clave respecto a su semana previa
  interface ExerciseWeekPerf {
    name: string;
    isCompound: boolean;
    prevWeekBestScore: number | null;
    currentWeekBestScore: number | null;
    orderedScores: Array<{ ymd: string; score: number }>;
  }

  const exercisePerfMap = new Map<string, ExerciseWeekPerf>();
  let totalRirSum = 0;
  let totalRirCount = 0;

  let maxConsecutiveRirZeroStreak = 0;
  let currentRirZeroStreak = 0;
  const rirZeroCompoundExercises = new Set<string>();

  for (const session of analysisLogs) {
    const sessionYmd = getLocalDateString(session.completedAt || session.startedAt);
    const isCurrentWeek = Boolean(sessionYmd && sessionYmd >= oneWeekAgoYmd);

    let sessionCompoundRirCount = 0;
    let sessionCompoundRirZeroCount = 0;
    const sessionCompoundNames: string[] = [];

    for (const ex of session.exercisesSnapshot || []) {
      const workingSets = (ex.sets || []).filter(
        s => s.completed && s.type !== 'warmup' && s.type !== 'dropset' && s.reps > 0 && s.weightKg >= 0
      );
      if (workingSets.length === 0) continue;

      const canon = canonicalizeExercise(ex.exerciseId, ex.exerciseName).canonicalId || ex.exerciseId;
      const compound = isCompoundExercise(ex.exerciseId, ex.exerciseName);

      let bestScore = 0;
      for (const s of workingSets) {
        const sc = computeTopSetPerformanceScore(Number(s.weightKg) || 0, Number(s.reps) || 0);
        if (sc > bestScore) bestScore = sc;

        if (typeof s.rir === 'number' && Number.isFinite(s.rir)) {
          totalRirSum += s.rir;
          totalRirCount += 1;
          if (compound) {
            sessionCompoundRirCount += 1;
            if (s.rir <= 0.5) {
              sessionCompoundRirZeroCount += 1;
            }
          }
        }
      }

      if (compound && workingSets.some(s => typeof s.rir === 'number' && s.rir <= 0.5)) {
        sessionCompoundNames.push(ex.exerciseName);
      }

      const existing = exercisePerfMap.get(canon) || {
        name: ex.exerciseName,
        isCompound: compound,
        prevWeekBestScore: null,
        currentWeekBestScore: null,
        orderedScores: [],
      };
      existing.orderedScores.push({ ymd: sessionYmd, score: bestScore });
      if (isCurrentWeek) {
        existing.currentWeekBestScore =
          existing.currentWeekBestScore === null
            ? bestScore
            : Math.max(existing.currentWeekBestScore, bestScore);
      } else {
        existing.prevWeekBestScore =
          existing.prevWeekBestScore === null
            ? bestScore
            : Math.max(existing.prevWeekBestScore, bestScore);
      }
      exercisePerfMap.set(canon, existing);
    }

    const majorityCompoundRirZero =
      sessionCompoundRirCount >= 2 &&
      sessionCompoundRirZeroCount >= Math.ceil(sessionCompoundRirCount / 2);

    if (majorityCompoundRirZero) {
      currentRirZeroStreak += 1;
      if (currentRirZeroStreak > maxConsecutiveRirZeroStreak) {
        maxConsecutiveRirZeroStreak = currentRirZeroStreak;
      }
      sessionCompoundNames.forEach(n => rirZeroCompoundExercises.add(n));
    } else if (sessionCompoundRirCount >= 2) {
      currentRirZeroStreak = 0;
    }
  }

  const droppedExercises: string[] = [];
  exercisePerfMap.forEach(perf => {
    if (perf.prevWeekBestScore !== null && perf.currentWeekBestScore !== null) {
      if (perf.currentWeekBestScore < perf.prevWeekBestScore * 0.985) {
        droppedExercises.push(perf.name);
      }
      return;
    }
    if (perf.orderedScores.length >= 2) {
      const latest = perf.orderedScores[perf.orderedScores.length - 1];
      const prior = perf.orderedScores[perf.orderedScores.length - 2];
      if (latest.score < prior.score * 0.985) {
        droppedExercises.push(perf.name);
      }
    }
  });

  const hasTopSetRegressionSignal = droppedExercises.length >= 2;
  const hasSustainedRirZeroSignal = maxConsecutiveRirZeroStreak >= 2;

  // 3) Señal 3: Final de bloque (última semana del mesociclo activo con fatiga acumulada alta)
  let isEndOfBlockHighFatigue = false;
  const recentAvgRir = totalRirCount > 0 ? totalRirSum / totalRirCount : null;
  if (activeMesocycle && activeMesocycle.status === 'active') {
    const startDate = getLocalDateString(activeMesocycle.startDate) || refYmd;
    const rawOffset = diffDaysInclusive(startDate, refYmd);
    const currentWeek =
      rawOffset < 0
        ? 1
        : Math.min(activeMesocycle.durationWeeks, Math.max(1, Math.floor(rawOffset / 7) + 1));

    const isFinalWeekOfBlock = rawOffset >= 0 && currentWeek === activeMesocycle.durationWeeks;
    if (isFinalWeekOfBlock) {
      const hasAccumulatedFatigue =
        droppedExercises.length >= 1 ||
        maxConsecutiveRirZeroStreak >= 1 ||
        (recentAvgRir !== null && recentAvgRir <= 1.2) ||
        analysisLogs.length >= 4;
      if (hasAccumulatedFatigue) {
        isEndOfBlockHighFatigue = true;
      }
    }
  }

  const triggeredSignalsCount =
    (hasTopSetRegressionSignal ? 1 : 0) +
    (hasSustainedRirZeroSignal ? 1 : 0) +
    (isEndOfBlockHighFatigue ? 1 : 0);

  const shouldDeload = triggeredSignalsCount > 0;
  const confidence: DeloadConfidence = !shouldDeload
    ? 'low'
    : triggeredSignalsCount >= 2 || droppedExercises.length >= 3 || maxConsecutiveRirZeroStreak >= 3
      ? 'high'
      : 'medium';

  const affectedSet = new Set<string>([...droppedExercises, ...rirZeroCompoundExercises]);
  const affectedExercises = Array.from(affectedSet).slice(0, 6);

  const reasonParts: string[] = [];
  if (hasTopSetRegressionSignal) {
    reasonParts.push(`Caída de Top Set en ${droppedExercises.length} ejercicios`);
  }
  if (hasSustainedRirZeroSignal) {
    reasonParts.push(`RIR 0 sostenido en compuestos (${maxConsecutiveRirZeroStreak} ses. seguidas)`);
  }
  if (isEndOfBlockHighFatigue && activeMesocycle) {
    reasonParts.push(
      `Última semana del bloque (${activeMesocycle.durationWeeks}/${activeMesocycle.durationWeeks}) con fatiga acumulada`
    );
  }

  const reasonSummary = shouldDeload
    ? reasonParts.join(' · ')
    : 'Rendimiento y recuperación estables en las últimas 2 semanas.';

  return {
    shouldDeload,
    confidence,
    reasonSummary,
    affectedExercises,
    suggestedVolumeReductionPct: shouldDeload ? (confidence === 'high' ? 40 : 35) : 0,
    signals: {
      topSetDropsCount: droppedExercises.length,
      consecutiveRirZeroSessions: maxConsecutiveRirZeroStreak,
      isEndOfBlockHighFatigue,
    },
  };
}

