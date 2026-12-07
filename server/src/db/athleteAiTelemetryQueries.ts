/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — 14-Day Athlete Telemetry Queries for AI Weekly Coach
 *
 * Reads real athlete entities directly from Neon PostgreSQL (`user_entities`)
 * strictly isolated by authenticated `uid = $1` (zero cross-user access),
 * with an isomorphic in-memory fallback for non-PG unit test runtimes.
 */

import { isDatabaseConfigured, query } from './neonPool.js';
import {
  MUSCLE_SUBGROUP_LABELS,
  MUSCLE_SUBGROUP_ORDER,
  normalizeMuscleSubgroup,
} from '../domain/muscleSubgroups.js';

export interface SubgroupVolumeTelemetryItem {
  subgroup: string;
  label: string;
  sets: number;
  avgWeeklySets: number;
}

export interface Athlete14DayTelemetry {
  windowStartDate: string; // YYYY-MM-DD
  windowEndDate: string; // YYYY-MM-DD
  biometrics: {
    weightKg: number | null;
    targetCalories: number | null;
    targetProteinG: number | null;
    targetCarbsG: number | null;
    targetFatG: number | null;
    goal: string | null;
  };
  strength: {
    completedWorkouts: number;
    effectiveSets: number;
    warmupSets: number;
    totalTonnageKg: number;
    avgSessionRpe: number | null;
    effectiveSetsByMuscle: Record<string, number>;
    effectiveSetsBySubgroup: SubgroupVolumeTelemetryItem[];
    topExercises: Array<{ name: string; maxWeightKg: number; effectiveSets: number }>;
  };
  runningAndCardio: {
    totalSessions: number;
    runningSessions: number;
    totalRunningKm: number;
    avgRunningPaceSecPerKm: number | null;
    avgRunningPaceFormatted: string;
    totalCardioMinutes: number;
  };
  nutritionAndHydration: {
    loggedDaysCount: number;
    avgDailyCalories: number;
    avgDailyProteinG: number;
    avgDailyCarbsG: number;
    avgDailyFatsG: number;
    calorieAdherencePct: number | null;
    proteinAdherencePct: number | null;
    avgWaterLiters: number;
    fastingDaysCount: number;
  };
  bodyWeight: {
    latestWeightKg: number | null;
    earliest14dWeightKg: number | null;
    delta14dKg: number | null;
    measurementsCount: number;
  };
}

export interface TelemetryRawEntity {
  entityType: string;
  entityDate: string;
  createdAt: string;
  payload: Record<string, unknown>;
}

function toYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function extractDateFromPayload(entity: TelemetryRawEntity): string {
  const p = entity.payload || {};
  const candidates = [p.date, p.dateTime, p.startedAt, p.completedAt, entity.entityDate, entity.createdAt];
  for (const c of candidates) {
    if (typeof c === 'string' && /^\d{4}-\d{2}-\d{2}/.test(c.trim())) {
      return c.trim().slice(0, 10);
    }
  }
  return '';
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatPace(secPerKm: number | null): string {
  if (!secPerKm || !Number.isFinite(secPerKm) || secPerKm <= 0) return 'N/A';
  const rounded = Math.round(secPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /km`;
}

export function summarize14DayTelemetryFromEntities(
  entities: readonly TelemetryRawEntity[],
  nowMs = Date.now()
): Athlete14DayTelemetry {
  const windowEndDate = toYmd(nowMs);
  const windowStartDate = toYmd(nowMs - 13 * 24 * 60 * 60 * 1000);

  let latestBiometrics: Record<string, unknown> | null = null;
  let latestBiometricsTs = '';

  const executedWorkoutsInWindow: Array<Record<string, unknown>> = [];
  const workoutSetsInWindow: Array<Record<string, unknown>> = [];
  const cardioSessionsInWindow: Array<Record<string, unknown>> = [];
  const mealLogsInWindow: Array<{ date: string; payload: Record<string, unknown> }> = [];
  const dailyLogsInWindow: Array<{ date: string; payload: Record<string, unknown> }> = [];
  const biometricLogsAll: Array<{ date: string; recordedAt: string; weightKg: number }> = [];

  const workoutIdToMuscleFallback = new Map<string, string>();

  for (const entity of entities) {
    const p = entity.payload || {};
    const dateStr = extractDateFromPayload(entity);
    const in14d = dateStr >= windowStartDate && dateStr <= windowEndDate;

    switch (entity.entityType) {
      case 'BIOMETRICS': {
        const ts = typeof p.updatedAt === 'string' ? p.updatedAt : entity.createdAt || '';
        if (!latestBiometrics || ts >= latestBiometricsTs) {
          latestBiometrics = p;
          latestBiometricsTs = ts;
        }
        break;
      }
      case 'EXECUTED_WORKOUT': {
        if (Array.isArray(p.exercisesSnapshot)) {
          for (const ex of p.exercisesSnapshot) {
            if (ex && typeof ex === 'object') {
              const exObj = ex as Record<string, unknown>;
              const exId = typeof exObj.exerciseId === 'string' ? exObj.exerciseId : '';
              const mg = typeof exObj.muscleGroup === 'string' ? exObj.muscleGroup : '';
              if (exId && mg) workoutIdToMuscleFallback.set(exId, mg);
            }
          }
        }
        if (in14d) {
          executedWorkoutsInWindow.push(p);
        }
        break;
      }
      case 'WORKOUT_SET': {
        if (in14d) {
          workoutSetsInWindow.push(p);
        }
        break;
      }
      case 'CARDIO_SESSION': {
        if (in14d) {
          cardioSessionsInWindow.push(p);
        }
        break;
      }
      case 'MEAL_LOG': {
        if (in14d && dateStr) {
          mealLogsInWindow.push({ date: dateStr, payload: p });
        }
        break;
      }
      case 'DAILY_LOG': {
        if (in14d && dateStr) {
          dailyLogsInWindow.push({ date: dateStr, payload: p });
        }
        break;
      }
      case 'biometric_log': {
        const weightKg = toFiniteNumber(p.weightKg);
        if (weightKg !== null && weightKg > 0 && dateStr) {
          const recordedAt = typeof p.recordedAt === 'string' ? p.recordedAt : entity.createdAt || dateStr;
          biometricLogsAll.push({ date: dateStr, recordedAt, weightKg });
        }
        break;
      }
      default:
        break;
    }
  }

  // 1. Biometrics & Targets
  const targetCalories = toFiniteNumber(latestBiometrics?.targetCalories);
  const targetProteinG = toFiniteNumber(latestBiometrics?.targetProteinG);
  const targetCarbsG = toFiniteNumber(latestBiometrics?.targetCarbsG);
  const targetFatG = toFiniteNumber(latestBiometrics?.targetFatG);
  const bioWeightKg = toFiniteNumber(latestBiometrics?.weightKg);
  const bioGoal = typeof latestBiometrics?.goal === 'string' ? latestBiometrics.goal : null;

  // 2. Strength (workouts & sets)
  const completedWorkoutsList = executedWorkoutsInWindow.filter(
    w => w.status === 'completed' || w.status === undefined
  );
  const rpeValues = completedWorkoutsList
    .map(w => toFiniteNumber(w.sessionRpe))
    .filter((n): n is number => n !== null && n > 0);
  const avgSessionRpe =
    rpeValues.length > 0
      ? Math.round((rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length) * 10) / 10
      : null;

  let effectiveSets = 0;
  let warmupSets = 0;
  let totalTonnageKg = 0;
  const effectiveSetsByMuscle: Record<string, number> = {};
  const exerciseStats = new Map<string, { name: string; maxWeightKg: number; effectiveSets: number }>();

  for (const s of workoutSetsInWindow) {
    const setType = typeof s.type === 'string' ? s.type : typeof s.setType === 'string' ? s.setType : 'effective';
    const isWarmup = s.isWarmup === true || setType === 'warmup' || setType === 'calentamiento';
    if (isWarmup) {
      warmupSets++;
      continue;
    }
    if (s.completed === false) continue;

    effectiveSets++;
    const weight = Math.max(0, toFiniteNumber(s.weightKg) ?? 0);
    const reps = Math.max(0, toFiniteNumber(s.reps) ?? 0);
    totalTonnageKg += weight * reps;

    const exId = typeof s.exerciseId === 'string' ? s.exerciseId : '';
    const exName =
      (typeof s.exerciseName === 'string' && s.exerciseName.trim()) || 'Ejercicio';
    const rawMg =
      (typeof s.muscleGroup === 'string' && s.muscleGroup.trim()) ||
      (exId ? workoutIdToMuscleFallback.get(exId) : undefined) ||
      '';
    const mgKey = normalizeMuscleSubgroup(rawMg, exName);
    effectiveSetsByMuscle[mgKey] = (effectiveSetsByMuscle[mgKey] ?? 0) + 1;

    const key = exName.toLowerCase();
    const prev = exerciseStats.get(key) ?? { name: exName, maxWeightKg: 0, effectiveSets: 0 };
    prev.effectiveSets += 1;
    if (weight > prev.maxWeightKg) prev.maxWeightKg = weight;
    exerciseStats.set(key, prev);
  }

  const effectiveSetsBySubgroup: SubgroupVolumeTelemetryItem[] = MUSCLE_SUBGROUP_ORDER
    .map(subgroup => {
      const sets = effectiveSetsByMuscle[subgroup] ?? 0;
      return {
        subgroup,
        label: MUSCLE_SUBGROUP_LABELS[subgroup],
        sets,
        avgWeeklySets: Math.round((sets / 2) * 10) / 10,
      };
    })
    .filter(item => item.sets > 0)
    .sort((a, b) => b.sets - a.sets);

  const topExercises = [...exerciseStats.values()]
    .sort((a, b) => b.effectiveSets - a.effectiveSets || b.maxWeightKg - a.maxWeightKg)
    .slice(0, 6);

  // 3. Running & Cardio
  let totalCardioMinutes = 0;
  let runningSessions = 0;
  let totalRunningKm = 0;
  let totalRunningSeconds = 0;

  for (const c of cardioSessionsInWindow) {
    const durMin = toFiniteNumber(c.durationMinutes);
    const durSec = toFiniteNumber(c.durationSeconds);
    const minutes = durMin ?? (durSec ? durSec / 60 : 0);
    totalCardioMinutes += Math.max(0, minutes);

    const modality = typeof c.modality === 'string' ? c.modality.toLowerCase() : 'running';
    const distKm = Math.max(0, toFiniteNumber(c.distanceKm) ?? 0);
    if (modality === 'running' || distKm > 0) {
      runningSessions++;
      totalRunningKm += distKm;
      if (distKm > 0) {
        totalRunningSeconds += durSec ?? minutes * 60;
      }
    }
  }

  const avgRunningPaceSecPerKm =
    totalRunningKm > 0 && totalRunningSeconds > 0
      ? Math.round(totalRunningSeconds / totalRunningKm)
      : null;

  // 4. Nutrition & Hydration
  const nutritionByDay = new Map<
    string,
    { kcal: number; protein: number; carbs: number; fats: number; hasMeal: boolean; waterLiters: number; fasting: boolean }
  >();

  const ensureDay = (date: string) => {
    let entry = nutritionByDay.get(date);
    if (!entry) {
      entry = { kcal: 0, protein: 0, carbs: 0, fats: 0, hasMeal: false, waterLiters: 0, fasting: false };
      nutritionByDay.set(date, entry);
    }
    return entry;
  };

  for (const m of mealLogsInWindow) {
    const day = ensureDay(m.date);
    day.hasMeal = true;
    day.kcal += Math.max(0, toFiniteNumber(m.payload.kcal ?? m.payload.calories) ?? 0);
    day.protein += Math.max(0, toFiniteNumber(m.payload.protein) ?? 0);
    day.carbs += Math.max(0, toFiniteNumber(m.payload.carbs) ?? 0);
    day.fats += Math.max(0, toFiniteNumber(m.payload.fat ?? m.payload.fats) ?? 0);
  }

  let fastingDaysCount = 0;
  for (const d of dailyLogsInWindow) {
    const day = ensureDay(d.date);
    const water = Math.max(0, toFiniteNumber(d.payload.waterLiters) ?? 0);
    if (water > day.waterLiters) day.waterLiters = water;
    if (d.payload.fastingDeclared === true) {
      day.fasting = true;
      fastingDaysCount++;
    }
  }

  const mealActiveDays = [...nutritionByDay.values()].filter(d => d.hasMeal);
  const loggedDaysCount = mealActiveDays.length;

  const avgDailyCalories =
    loggedDaysCount > 0
      ? Math.round(mealActiveDays.reduce((s, d) => s + d.kcal, 0) / loggedDaysCount)
      : 0;
  const avgDailyProteinG =
    loggedDaysCount > 0
      ? Math.round((mealActiveDays.reduce((s, d) => s + d.protein, 0) / loggedDaysCount) * 10) / 10
      : 0;
  const avgDailyCarbsG =
    loggedDaysCount > 0
      ? Math.round((mealActiveDays.reduce((s, d) => s + d.carbs, 0) / loggedDaysCount) * 10) / 10
      : 0;
  const avgDailyFatsG =
    loggedDaysCount > 0
      ? Math.round((mealActiveDays.reduce((s, d) => s + d.fats, 0) / loggedDaysCount) * 10) / 10
      : 0;

  const waterDays = [...nutritionByDay.values()].filter(d => d.waterLiters > 0);
  const avgWaterLiters =
    waterDays.length > 0
      ? Math.round((waterDays.reduce((s, d) => s + d.waterLiters, 0) / waterDays.length) * 100) / 100
      : 0;

  const calorieAdherencePct =
    loggedDaysCount > 0 && targetCalories && targetCalories > 0
      ? Math.round((avgDailyCalories / targetCalories) * 100)
      : null;
  const proteinAdherencePct =
    loggedDaysCount > 0 && targetProteinG && targetProteinG > 0
      ? Math.round((avgDailyProteinG / targetProteinG) * 100)
      : null;

  // 5. Body weight evolution (latest vs earliest inside 14d or overall)
  const sortedWeights = [...biometricLogsAll].sort((a, b) =>
    a.date.localeCompare(b.date) || a.recordedAt.localeCompare(b.recordedAt)
  );
  const weightsIn14d = sortedWeights.filter(
    w => w.date >= windowStartDate && w.date <= windowEndDate
  );
  const latestWeightKg =
    sortedWeights.length > 0
      ? Math.round(sortedWeights[sortedWeights.length - 1].weightKg * 10) / 10
      : bioWeightKg;
  const earliest14dWeightKg =
    weightsIn14d.length >= 2
      ? Math.round(weightsIn14d[0].weightKg * 10) / 10
      : sortedWeights.length >= 2
        ? Math.round(sortedWeights[0].weightKg * 10) / 10
        : null;
  const delta14dKg =
    latestWeightKg !== null && earliest14dWeightKg !== null
      ? Math.round((latestWeightKg - earliest14dWeightKg) * 10) / 10
      : null;

  return {
    windowStartDate,
    windowEndDate,
    biometrics: {
      weightKg: bioWeightKg,
      targetCalories,
      targetProteinG,
      targetCarbsG,
      targetFatG,
      goal: bioGoal,
    },
    strength: {
      completedWorkouts: completedWorkoutsList.length,
      effectiveSets,
      warmupSets,
      totalTonnageKg: Math.round(totalTonnageKg),
      avgSessionRpe,
      effectiveSetsByMuscle,
      effectiveSetsBySubgroup,
      topExercises,
    },
    runningAndCardio: {
      totalSessions: cardioSessionsInWindow.length,
      runningSessions,
      totalRunningKm: Math.round(totalRunningKm * 10) / 10,
      avgRunningPaceSecPerKm,
      avgRunningPaceFormatted: formatPace(avgRunningPaceSecPerKm),
      totalCardioMinutes: Math.round(totalCardioMinutes),
    },
    nutritionAndHydration: {
      loggedDaysCount,
      avgDailyCalories,
      avgDailyProteinG,
      avgDailyCarbsG,
      avgDailyFatsG,
      calorieAdherencePct,
      proteinAdherencePct,
      avgWaterLiters,
      fastingDaysCount,
    },
    bodyWeight: {
      latestWeightKg,
      earliest14dWeightKg,
      delta14dKg,
      measurementsCount: weightsIn14d.length,
    },
  };
}

const TELEMETRY_ENTITY_TYPES = [
  'BIOMETRICS',
  'EXECUTED_WORKOUT',
  'WORKOUT_SET',
  'CARDIO_SESSION',
  'MEAL_LOG',
  'DAILY_LOG',
  'biometric_log',
];

/**
 * Parameterized Neon PostgreSQL query reading only authenticated `uid` rows.
 * Returns `null` if PostgreSQL is not configured (so caller can use in-memory adapter fallback).
 */
export async function get14DayAthleteTelemetryFromPg(
  uid: string,
  nowMs = Date.now()
): Promise<Athlete14DayTelemetry | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const cleanUid = uid.trim();
  if (!cleanUid) {
    throw new Error('INVALID_UID_FOR_TELEMETRY');
  }

  const res = await query<{
    entity_type: string;
    entity_date: string;
    created_at: Date | string;
    payload: Record<string, unknown>;
  }>(
    `SELECT entity_type, entity_date, created_at, payload
     FROM user_entities
     WHERE uid = $1
       AND entity_type = ANY($2::text[])`,
    [cleanUid, TELEMETRY_ENTITY_TYPES]
  );

  const entities: TelemetryRawEntity[] = res.rows.map(row => ({
    entityType: String(row.entity_type),
    entityDate: String(row.entity_date || ''),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at || ''),
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
  }));

  return summarize14DayTelemetryFromEntities(entities, nowMs);
}

// ============================================================================
// 28-Day Routine Progression & Fatigue Telemetry (AI Routine Coach)
// ============================================================================

export interface Athlete28DayRoutineCoachContext {
  windowStartDate: string;
  windowEndDate: string;
  activeRoutine: {
    id: string;
    name: string;
    goal: string;
    frequencyDays: number;
    totalPlannedWeeklySets: number;
    daysSummary: Array<{
      dayName: string;
      isRestDay: boolean;
      exercisesCount: number;
      plannedSets: number;
    }>;
    plannedExercises: Array<{
      name: string;
      muscleGroup: string;
      sets: number;
      repRange: string;
      targetRir: number | null;
    }>;
    plannedWeeklySetsBySubgroup: Record<string, number>;
  } | null;
  strength28d: {
    completedWorkouts: number;
    abandonedWorkouts: number;
    totalEffectiveSets: number;
    totalWarmupSets: number;
    totalTonnageKg: number;
    avgEffectiveRir: number | null;
    avgSessionRpe: number | null;
    weeklyBreakdown: Array<{
      weekLabel: string;
      workouts: number;
      effectiveSets: number;
      tonnageKg: number;
      avgRir: number | null;
      avgSessionRpe: number | null;
    }>;
    exerciseLoadProgression: Array<{
      name: string;
      muscleGroup: string;
      sessionsCount: number;
      earliestMaxWeightKg: number;
      latestMaxWeightKg: number;
      weightDeltaKg: number;
      earliestEst1RMKg: number;
      latestEst1RMKg: number;
      est1RMDeltaPct: number | null;
      latestAvgRir: number | null;
    }>;
    effectiveSetsByMuscle: Record<string, number>;
    effectiveSetsBySubgroup28d: SubgroupVolumeTelemetryItem[];
  };
  runningAndCardio28d: {
    totalSessions: number;
    runningSessions: number;
    totalRunningKm: number;
    avgRunningPaceFormatted: string;
    totalCardioMinutes: number;
    weeklyCardio: Array<{
      weekLabel: string;
      sessions: number;
      runningKm: number;
      minutes: number;
    }>;
  };
}

function estimate1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightKg * 10) / 10;
  return Math.round(weightKg * (1 + Math.min(reps, 30) / 30) * 10) / 10;
}

function computeWeekBucketIndex(dateStr: string, windowStartMs: number): number {
  const parsedMs = Date.parse(`${dateStr}T12:00:00Z`);
  if (!Number.isFinite(parsedMs)) return 3;
  const diffDays = Math.floor((parsedMs - windowStartMs) / (24 * 60 * 60 * 1000));
  if (diffDays < 7) return 0;
  if (diffDays < 14) return 1;
  if (diffDays < 21) return 2;
  return 3;
}

const WEEK_LABELS_28D = [
  'Semana -4 (días 1-7)',
  'Semana -3 (días 8-14)',
  'Semana -2 (días 15-21)',
  'Semana -1 (últimos 7d)',
] as const;

export function summarize28DayRoutineCoachContextFromEntities(
  entities: readonly TelemetryRawEntity[],
  nowMs = Date.now()
): Athlete28DayRoutineCoachContext {
  const windowEndDate = toYmd(nowMs);
  const windowStartMs = nowMs - 27 * 24 * 60 * 60 * 1000;
  const windowStartDate = toYmd(windowStartMs);

  const routines: Array<{ updatedAt: string; payload: Record<string, unknown> }> = [];
  const workoutsIn28d: Array<{ date: string; payload: Record<string, unknown> }> = [];
  const setsIn28d: Array<{ date: string; createdAt: string; payload: Record<string, unknown> }> = [];
  const cardioIn28d: Array<{ date: string; payload: Record<string, unknown> }> = [];
  const exerciseIdToMuscle = new Map<string, string>();

  for (const entity of entities) {
    const p = entity.payload || {};
    const dateStr = extractDateFromPayload(entity);
    const in28d = Boolean(dateStr && dateStr >= windowStartDate && dateStr <= windowEndDate);

    switch (entity.entityType) {
      case 'WORKOUT_ROUTINE': {
        const updatedAt =
          typeof p.updatedAt === 'string' ? p.updatedAt : entity.createdAt || '';
        routines.push({ updatedAt, payload: p });
        break;
      }
      case 'EXECUTED_WORKOUT': {
        if (Array.isArray(p.exercisesSnapshot)) {
          for (const ex of p.exercisesSnapshot) {
            if (ex && typeof ex === 'object') {
              const exObj = ex as Record<string, unknown>;
              const exId = typeof exObj.exerciseId === 'string' ? exObj.exerciseId : '';
              const mg = typeof exObj.muscleGroup === 'string' ? exObj.muscleGroup : '';
              if (exId && mg) exerciseIdToMuscle.set(exId, mg);
            }
          }
        }
        if (in28d) {
          workoutsIn28d.push({ date: dateStr, payload: p });
        }
        break;
      }
      case 'WORKOUT_SET': {
        if (in28d) {
          setsIn28d.push({ date: dateStr, createdAt: entity.createdAt, payload: p });
        }
        break;
      }
      case 'CARDIO_SESSION': {
        if (in28d) {
          cardioIn28d.push({ date: dateStr, payload: p });
        }
        break;
      }
      default:
        break;
    }
  }

  // Pick active routine (prefer isActive === true or isDefault === true, else most recently updated)
  routines.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const pickedRoutine =
    routines.find(r => r.payload.isActive === true) ||
    routines.find(r => r.payload.isDefault === true) ||
    routines[0] ||
    null;

  let activeRoutine: Athlete28DayRoutineCoachContext['activeRoutine'] = null;
  if (pickedRoutine) {
    const rp = pickedRoutine.payload;
    const rawDays = Array.isArray(rp.days) ? rp.days : [];
    const daysSummary: Array<{
      dayName: string;
      isRestDay: boolean;
      exercisesCount: number;
      plannedSets: number;
    }> = [];
    const plannedExercises: Array<{
      name: string;
      muscleGroup: string;
      sets: number;
      repRange: string;
      targetRir: number | null;
    }> = [];

    let totalPlannedWeeklySets = 0;
    const plannedWeeklySetsBySubgroup: Record<string, number> = {};

    for (const d of rawDays) {
      if (!d || typeof d !== 'object') continue;
      const dayObj = d as Record<string, unknown>;
      const isRestDay = dayObj.isRestDay === true;
      const dayName =
        (typeof dayObj.shortName === 'string' && dayObj.shortName.trim()) ||
        (typeof dayObj.name === 'string' && dayObj.name.trim()) ||
        'Día';
      const exList = Array.isArray(dayObj.exercises) ? dayObj.exercises : [];
      let dayPlannedSets = 0;

      for (const ex of exList) {
        if (!ex || typeof ex !== 'object') continue;
        const exObj = ex as Record<string, unknown>;
        const sets = Math.max(1, Math.round(toFiniteNumber(exObj.sets) ?? 3));
        dayPlannedSets += sets;
        totalPlannedWeeklySets += sets;

        const repsMin = Math.max(1, Math.round(toFiniteNumber(exObj.repsMin) ?? 8));
        const repsMax = Math.max(repsMin, Math.round(toFiniteNumber(exObj.repsMax) ?? 12));
        const targetRir = toFiniteNumber(exObj.targetRir);
        const exName =
          (typeof exObj.exerciseName === 'string' && exObj.exerciseName.trim()) ||
          (typeof exObj.exerciseId === 'string' && exObj.exerciseId.trim()) ||
          'Ejercicio';
        const rawMg = typeof exObj.muscleGroup === 'string' ? exObj.muscleGroup.trim() : '';
        const mg = normalizeMuscleSubgroup(rawMg, exName);
        plannedWeeklySetsBySubgroup[mg] = (plannedWeeklySetsBySubgroup[mg] ?? 0) + sets;

        if (plannedExercises.length < 36) {
          plannedExercises.push({
            name: exName,
            muscleGroup: mg,
            sets,
            repRange: repsMin === repsMax ? `${repsMin}` : `${repsMin}-${repsMax}`,
            targetRir,
          });
        }
      }

      daysSummary.push({
        dayName,
        isRestDay,
        exercisesCount: exList.length,
        plannedSets: dayPlannedSets,
      });
    }

    activeRoutine = {
      id: typeof rp.id === 'string' ? rp.id : 'active_routine',
      name: typeof rp.name === 'string' && rp.name.trim() ? rp.name.trim() : 'Rutina Activa',
      goal: typeof rp.goal === 'string' && rp.goal.trim() ? rp.goal.trim() : 'hipertrofia',
      frequencyDays: Math.max(1, Math.round(toFiniteNumber(rp.frequencyDays) ?? daysSummary.filter(d => !d.isRestDay).length ?? 4)),
      totalPlannedWeeklySets,
      daysSummary,
      plannedExercises,
      plannedWeeklySetsBySubgroup,
    };
  }

  // Strength 28d metrics + weekly breakdown + per-exercise load progression
  const weeklyWorkouts = [0, 0, 0, 0];
  const weeklyRpeSums = [0, 0, 0, 0];
  const weeklyRpeCounts = [0, 0, 0, 0];
  const weeklySetsCount = [0, 0, 0, 0];
  const weeklyTonnage = [0, 0, 0, 0];
  const weeklyRirSums = [0, 0, 0, 0];
  const weeklyRirCounts = [0, 0, 0, 0];

  let completedWorkouts = 0;
  let abandonedWorkouts = 0;
  let allRpeSum = 0;
  let allRpeCount = 0;

  for (const w of workoutsIn28d) {
    if (w.payload.status === 'abandoned') {
      abandonedWorkouts++;
      continue;
    }
    if (w.payload.status === 'in_progress') continue;
    completedWorkouts++;
    const bucket = computeWeekBucketIndex(w.date, windowStartMs);
    weeklyWorkouts[bucket]++;
    const rpe = toFiniteNumber(w.payload.sessionRpe);
    if (rpe !== null && rpe > 0) {
      allRpeSum += rpe;
      allRpeCount++;
      weeklyRpeSums[bucket] += rpe;
      weeklyRpeCounts[bucket]++;
    }
  }

  let totalEffectiveSets = 0;
  let totalWarmupSets = 0;
  let totalTonnageKg = 0;
  let allRirSum = 0;
  let allRirCount = 0;
  const effectiveSetsByMuscle: Record<string, number> = {};

  interface ExerciseDayObs {
    date: string;
    workoutKey: string;
    maxWeightKg: number;
    bestEst1RMKg: number;
    rirSum: number;
    rirCount: number;
  }

  const perExerciseHistory = new Map<
    string,
    {
      name: string;
      muscleGroup: string;
      bySession: Map<string, ExerciseDayObs>;
    }
  >();

  for (const s of setsIn28d) {
    const sp = s.payload;
    const setType =
      typeof sp.type === 'string'
        ? sp.type
        : typeof sp.setType === 'string'
          ? sp.setType
          : 'effective';
    const isWarmup =
      sp.isWarmup === true || setType === 'warmup' || setType === 'calentamiento';
    if (isWarmup) {
      totalWarmupSets++;
      continue;
    }
    if (sp.completed === false) continue;

    const bucket = computeWeekBucketIndex(s.date, windowStartMs);
    const weight = Math.max(0, toFiniteNumber(sp.weightKg) ?? 0);
    const reps = Math.max(0, toFiniteNumber(sp.reps) ?? 0);
    const rir = toFiniteNumber(sp.rir);

    totalEffectiveSets++;
    weeklySetsCount[bucket]++;
    const setTonnage = weight * reps;
    totalTonnageKg += setTonnage;
    weeklyTonnage[bucket] += setTonnage;

    if (rir !== null && rir >= 0 && rir <= 10) {
      allRirSum += rir;
      allRirCount++;
      weeklyRirSums[bucket] += rir;
      weeklyRirCounts[bucket]++;
    }

    const exId = typeof sp.exerciseId === 'string' ? sp.exerciseId : '';
    const exName =
      (typeof sp.exerciseName === 'string' && sp.exerciseName.trim()) ||
      exId ||
      'Ejercicio';
    const rawMg =
      (typeof sp.muscleGroup === 'string' && sp.muscleGroup.trim()) ||
      (exId ? exerciseIdToMuscle.get(exId) : undefined) ||
      '';
    const mg = normalizeMuscleSubgroup(rawMg, exName);
    effectiveSetsByMuscle[mg] = (effectiveSetsByMuscle[mg] ?? 0) + 1;

    const exKey = exName.toLowerCase();
    let exEntry = perExerciseHistory.get(exKey);
    if (!exEntry) {
      exEntry = { name: exName, muscleGroup: mg, bySession: new Map() };
      perExerciseHistory.set(exKey, exEntry);
    }

    const workoutKey =
      (typeof sp.workoutId === 'string' && sp.workoutId.trim()) || s.date;
    let obs = exEntry.bySession.get(workoutKey);
    if (!obs) {
      obs = {
        date: s.date,
        workoutKey,
        maxWeightKg: 0,
        bestEst1RMKg: 0,
        rirSum: 0,
        rirCount: 0,
      };
      exEntry.bySession.set(workoutKey, obs);
    }
    if (weight > obs.maxWeightKg) obs.maxWeightKg = weight;
    const est1rm = toFiniteNumber(sp.estimated1RM) ?? estimate1RM(weight, reps);
    if (est1rm > obs.bestEst1RMKg) obs.bestEst1RMKg = est1rm;
    if (rir !== null && rir >= 0 && rir <= 10) {
      obs.rirSum += rir;
      obs.rirCount++;
    }
  }

  const exerciseLoadProgression = [...perExerciseHistory.values()]
    .map(entry => {
      const sessions = [...entry.bySession.values()].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      const first = sessions[0];
      const latest = sessions[sessions.length - 1];
      const weightDeltaKg = Math.round((latest.maxWeightKg - first.maxWeightKg) * 10) / 10;
      const est1RMDeltaPct =
        first.bestEst1RMKg > 0 && sessions.length >= 2
          ? Math.round(((latest.bestEst1RMKg - first.bestEst1RMKg) / first.bestEst1RMKg) * 1000) / 10
          : null;
      const latestAvgRir =
        latest.rirCount > 0 ? Math.round((latest.rirSum / latest.rirCount) * 10) / 10 : null;

      return {
        name: entry.name,
        muscleGroup: entry.muscleGroup,
        sessionsCount: sessions.length,
        earliestMaxWeightKg: Math.round(first.maxWeightKg * 10) / 10,
        latestMaxWeightKg: Math.round(latest.maxWeightKg * 10) / 10,
        weightDeltaKg,
        earliestEst1RMKg: Math.round(first.bestEst1RMKg * 10) / 10,
        latestEst1RMKg: Math.round(latest.bestEst1RMKg * 10) / 10,
        est1RMDeltaPct,
        latestAvgRir,
      };
    })
    .sort((a, b) => b.sessionsCount - a.sessionsCount || b.latestMaxWeightKg - a.latestMaxWeightKg)
    .slice(0, 14);

  const weeklyBreakdown = WEEK_LABELS_28D.map((weekLabel, idx) => ({
    weekLabel,
    workouts: weeklyWorkouts[idx],
    effectiveSets: weeklySetsCount[idx],
    tonnageKg: Math.round(weeklyTonnage[idx]),
    avgRir:
      weeklyRirCounts[idx] > 0
        ? Math.round((weeklyRirSums[idx] / weeklyRirCounts[idx]) * 10) / 10
        : null,
    avgSessionRpe:
      weeklyRpeCounts[idx] > 0
        ? Math.round((weeklyRpeSums[idx] / weeklyRpeCounts[idx]) * 10) / 10
        : null,
  }));

  // Running & cardio 28d
  let totalCardioMinutes = 0;
  let runningSessions = 0;
  let totalRunningKm = 0;
  let totalRunningSeconds = 0;
  const weeklyCardioSessions = [0, 0, 0, 0];
  const weeklyRunningKm = [0, 0, 0, 0];
  const weeklyCardioMinutes = [0, 0, 0, 0];

  for (const c of cardioIn28d) {
    const cp = c.payload;
    const bucket = computeWeekBucketIndex(c.date, windowStartMs);
    const durMin = toFiniteNumber(cp.durationMinutes);
    const durSec = toFiniteNumber(cp.durationSeconds);
    const minutes = Math.max(0, durMin ?? (durSec ? durSec / 60 : 0));
    totalCardioMinutes += minutes;
    weeklyCardioSessions[bucket]++;
    weeklyCardioMinutes[bucket] += minutes;

    const modality = typeof cp.modality === 'string' ? cp.modality.toLowerCase() : 'running';
    const distKm = Math.max(0, toFiniteNumber(cp.distanceKm) ?? 0);
    if (modality === 'running' || distKm > 0) {
      runningSessions++;
      totalRunningKm += distKm;
      weeklyRunningKm[bucket] += distKm;
      if (distKm > 0) {
        totalRunningSeconds += durSec ?? minutes * 60;
      }
    }
  }

  const avgRunningPaceSecPerKm =
    totalRunningKm > 0 && totalRunningSeconds > 0
      ? Math.round(totalRunningSeconds / totalRunningKm)
      : null;

  const weeklyCardio = WEEK_LABELS_28D.map((weekLabel, idx) => ({
    weekLabel,
    sessions: weeklyCardioSessions[idx],
    runningKm: Math.round(weeklyRunningKm[idx] * 10) / 10,
    minutes: Math.round(weeklyCardioMinutes[idx]),
  }));

  const effectiveSetsBySubgroup28d: SubgroupVolumeTelemetryItem[] = MUSCLE_SUBGROUP_ORDER.map(
    subgroup => {
      const sets = effectiveSetsByMuscle[subgroup] ?? 0;
      return {
        subgroup,
        label: MUSCLE_SUBGROUP_LABELS[subgroup],
        sets,
        avgWeeklySets: Math.round((sets / 4) * 10) / 10,
      };
    }
  ).sort((a, b) => b.sets - a.sets);

  return {
    windowStartDate,
    windowEndDate,
    activeRoutine,
    strength28d: {
      completedWorkouts,
      abandonedWorkouts,
      totalEffectiveSets,
      totalWarmupSets,
      totalTonnageKg: Math.round(totalTonnageKg),
      avgEffectiveRir:
        allRirCount > 0 ? Math.round((allRirSum / allRirCount) * 10) / 10 : null,
      avgSessionRpe:
        allRpeCount > 0 ? Math.round((allRpeSum / allRpeCount) * 10) / 10 : null,
      weeklyBreakdown,
      exerciseLoadProgression,
      effectiveSetsByMuscle,
      effectiveSetsBySubgroup28d,
    },
    runningAndCardio28d: {
      totalSessions: cardioIn28d.length,
      runningSessions,
      totalRunningKm: Math.round(totalRunningKm * 10) / 10,
      avgRunningPaceFormatted: formatPace(avgRunningPaceSecPerKm),
      totalCardioMinutes: Math.round(totalCardioMinutes),
      weeklyCardio,
    },
  };
}

const ROUTINE_COACH_ENTITY_TYPES = [
  'WORKOUT_ROUTINE',
  'EXECUTED_WORKOUT',
  'WORKOUT_SET',
  'CARDIO_SESSION',
];

/**
 * Parameterized Neon PostgreSQL query reading 28-day routine, strength & cardio telemetry
 * strictly for the authenticated `uid`. Returns `null` when PostgreSQL is unconfigured.
 */
export async function get28DayRoutineCoachContextFromPg(
  uid: string,
  nowMs = Date.now()
): Promise<Athlete28DayRoutineCoachContext | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const cleanUid = uid.trim();
  if (!cleanUid) {
    throw new Error('INVALID_UID_FOR_ROUTINE_COACH');
  }

  const res = await query<{
    entity_type: string;
    entity_date: string;
    created_at: Date | string;
    payload: Record<string, unknown>;
  }>(
    `SELECT entity_type, entity_date, created_at, payload
     FROM user_entities
     WHERE uid = $1
       AND entity_type = ANY($2::text[])`,
    [cleanUid, ROUTINE_COACH_ENTITY_TYPES]
  );

  const entities: TelemetryRawEntity[] = res.rows.map(row => ({
    entityType: String(row.entity_type),
    entityDate: String(row.entity_date || ''),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at || ''),
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
  }));

  return summarize28DayRoutineCoachContextFromEntities(entities, nowMs);
}
