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
    const rawMg =
      (typeof s.muscleGroup === 'string' && s.muscleGroup.trim()) ||
      (exId ? workoutIdToMuscleFallback.get(exId) : undefined) ||
      'general';
    const mgKey = rawMg.toLowerCase();
    effectiveSetsByMuscle[mgKey] = (effectiveSetsByMuscle[mgKey] ?? 0) + 1;

    const exName =
      (typeof s.exerciseName === 'string' && s.exerciseName.trim()) || 'Ejercicio';
    const key = exName.toLowerCase();
    const prev = exerciseStats.get(key) ?? { name: exName, maxWeightKg: 0, effectiveSets: 0 };
    prev.effectiveSets += 1;
    if (weight > prev.maxWeightKg) prev.maxWeightKg = weight;
    exerciseStats.set(key, prev);
  }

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
