/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Platform-Wide Real Analytics Service
 * Computes body-weight evolution (`biometric_log`), running weekly volume & pace (`cardioSessions`),
 * nutritional adherence (`mealLogs` + `dailyLogsByDate` vs `biometrics`), and next scheduled routine day
 * purely from persisted AppContext / Neon DB entities. Zero mock data.
 */

import type {
  BiometricConfig,
  BiometricLogEntry,
  CardioSession,
  DailyLogEntry,
  MealLogItem,
} from '../types';
import type { ExecutedWorkout, RoutineDay, WorkoutRoutine } from '../types/workout';
import {
  getLocalDateString,
  getTodayLocalDateString,
  getWeekStartEnd,
  shiftDate,
  shiftWeek,
} from './dateUtils';

export interface BodyWeightPoint {
  id: string;
  date: string;
  recordedAt: string;
  weightKg: number;
  bodyFatPct?: number;
  notes?: string;
  deltaFromStartKg: number;
}

export interface BodyWeightEvolutionResult {
  points: BodyWeightPoint[];
  latestWeightKg: number | null;
  previousWeightKg: number | null;
  latestDeltaKg: number | null;
  totalDeltaKg: number | null;
  minWeightKg: number | null;
  maxWeightKg: number | null;
  hasChartData: boolean;
}

export function computeBodyWeightEvolution(
  biometricLogs: BiometricLogEntry[]
): BodyWeightEvolutionResult {
  const valid = (biometricLogs || [])
    .filter(log => typeof log.weightKg === 'number' && Number.isFinite(log.weightKg) && log.weightKg > 0)
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.recordedAt || '').localeCompare(b.recordedAt || '');
    });

  if (valid.length === 0) {
    return {
      points: [],
      latestWeightKg: null,
      previousWeightKg: null,
      latestDeltaKg: null,
      totalDeltaKg: null,
      minWeightKg: null,
      maxWeightKg: null,
      hasChartData: false,
    };
  }

  const firstWeight = valid[0].weightKg;
  const points: BodyWeightPoint[] = valid.map(log => ({
    id: log.id,
    date: log.date,
    recordedAt: log.recordedAt,
    weightKg: Math.round(log.weightKg * 10) / 10,
    bodyFatPct: log.bodyFatPct,
    notes: log.notes,
    deltaFromStartKg: Math.round((log.weightKg - firstWeight) * 10) / 10,
  }));

  const latest = points[points.length - 1];
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  const weights = points.map(p => p.weightKg);

  return {
    points,
    latestWeightKg: latest.weightKg,
    previousWeightKg: prev ? prev.weightKg : null,
    latestDeltaKg: prev ? Math.round((latest.weightKg - prev.weightKg) * 10) / 10 : null,
    totalDeltaKg: points.length >= 2 ? Math.round((latest.weightKg - firstWeight) * 10) / 10 : null,
    minWeightKg: Math.min(...weights),
    maxWeightKg: Math.max(...weights),
    hasChartData: points.length >= 2,
  };
}

export interface RunningWeeklyBucket {
  weekStart: string;
  weekEnd: string;
  labelShort: string;
  labelFull: string;
  distanceKm: number;
  sessionsCount: number;
  totalSeconds: number;
  avgPaceSecPerKm: number | null;
}

export interface RunningAnalyticsResult {
  weeklyBuckets: RunningWeeklyBucket[];
  totalSessions: number;
  totalDistanceKm: number;
  longestRunKm: number;
  avgPaceSecPerKm: number | null;
  currentWeekKm: number;
  currentWeekSessions: number;
  currentWeekPaceSecPerKm: number | null;
  hasChartData: boolean;
}

export function isRunningCardioSession(session: CardioSession): boolean {
  if (session.modality === 'running') return true;
  if (session.modality === 'hiit' || session.modality === 'walk') return false;
  const lower = `${session.title || ''} ${session.details || ''}`.toLowerCase();
  if (lower.includes('hiit') || lower.includes('interval') || lower.includes('caminat')) {
    return false;
  }
  return typeof session.distanceKm === 'number' && session.distanceKm > 0;
}

export function formatPaceMinPerKm(paceSecPerKm?: number | null): string {
  if (!paceSecPerKm || !Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) return '—';
  const rounded = Math.round(paceSecPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')} min/km`;
}

export function computeRunningAnalytics(
  cardioSessions: CardioSession[],
  weeksCount: number = 8,
  refDateStr?: string
): RunningAnalyticsResult {
  const anchorDate = refDateStr || getTodayLocalDateString();
  const runningSessions = (cardioSessions || []).filter(isRunningCardioSession);

  const currentWeek = getWeekStartEnd(anchorDate);
  const weekCountSafe = Math.max(4, Math.min(26, weeksCount));

  const weeklyBuckets: RunningWeeklyBucket[] = [];
  for (let offset = -(weekCountSafe - 1); offset <= 0; offset++) {
    const shiftedDate = offset === 0 ? anchorDate : shiftWeek(anchorDate, offset);
    const info = getWeekStartEnd(shiftedDate);
    const matching = runningSessions.filter(
      s => s.date >= info.weekStart && s.date <= info.weekEnd
    );

    let distanceKm = 0;
    let totalSeconds = 0;
    let pacedDistanceKm = 0;
    let pacedSeconds = 0;

    for (const s of matching) {
      const dist =
        typeof s.distanceKm === 'number' && Number.isFinite(s.distanceKm) && s.distanceKm > 0
          ? s.distanceKm
          : 0;
      const secs =
        typeof s.durationSeconds === 'number' && Number.isFinite(s.durationSeconds) && s.durationSeconds > 0
          ? s.durationSeconds
          : Math.round((s.durationMinutes || 0) * 60);

      distanceKm += dist;
      totalSeconds += secs;
      if (dist > 0 && secs > 0) {
        pacedDistanceKm += dist;
        pacedSeconds += secs;
      }
    }

    const avgPaceSecPerKm =
      pacedDistanceKm > 0 && pacedSeconds > 0 ? Math.round(pacedSeconds / pacedDistanceKm) : null;

    const [, m, d] = info.weekStart.split('-');
    weeklyBuckets.push({
      weekStart: info.weekStart,
      weekEnd: info.weekEnd,
      labelShort: `${d}/${m}`,
      labelFull: info.label,
      distanceKm: Math.round(distanceKm * 10) / 10,
      sessionsCount: matching.length,
      totalSeconds,
      avgPaceSecPerKm,
    });
  }

  let totalDistanceKm = 0;
  let longestRunKm = 0;
  let totalPacedDistance = 0;
  let totalPacedSeconds = 0;
  let currentWeekKm = 0;
  let currentWeekSessions = 0;
  let currentWeekPacedDist = 0;
  let currentWeekPacedSec = 0;

  for (const s of runningSessions) {
    const dist =
      typeof s.distanceKm === 'number' && Number.isFinite(s.distanceKm) && s.distanceKm > 0
        ? s.distanceKm
        : 0;
    const secs =
      typeof s.durationSeconds === 'number' && Number.isFinite(s.durationSeconds) && s.durationSeconds > 0
        ? s.durationSeconds
        : Math.round((s.durationMinutes || 0) * 60);

    totalDistanceKm += dist;
    if (dist > longestRunKm) longestRunKm = dist;
    if (dist > 0 && secs > 0) {
      totalPacedDistance += dist;
      totalPacedSeconds += secs;
    }

    if (s.date >= currentWeek.weekStart && s.date <= currentWeek.weekEnd) {
      currentWeekSessions += 1;
      currentWeekKm += dist;
      if (dist > 0 && secs > 0) {
        currentWeekPacedDist += dist;
        currentWeekPacedSec += secs;
      }
    }
  }

  const sessionsWithDistance = runningSessions.filter(
    s => typeof s.distanceKm === 'number' && s.distanceKm > 0
  ).length;

  return {
    weeklyBuckets,
    totalSessions: runningSessions.length,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    longestRunKm: Math.round(longestRunKm * 10) / 10,
    avgPaceSecPerKm:
      totalPacedDistance > 0 && totalPacedSeconds > 0
        ? Math.round(totalPacedSeconds / totalPacedDistance)
        : null,
    currentWeekKm: Math.round(currentWeekKm * 10) / 10,
    currentWeekSessions,
    currentWeekPaceSecPerKm:
      currentWeekPacedDist > 0 && currentWeekPacedSec > 0
        ? Math.round(currentWeekPacedSec / currentWeekPacedDist)
        : null,
    hasChartData: sessionsWithDistance >= 2,
  };
}

export interface NutritionAdherenceDay {
  dateStr: string;
  labelShort: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  waterLiters: number;
  mealCount: number;
  fastingDeclared: boolean;
  hasData: boolean;
  calorieAdherencePct: number | null;
  proteinAdherencePct: number | null;
}

export interface NutritionAdherenceResult {
  windowDays: 7 | 30;
  days: NutritionAdherenceDay[];
  loggedDaysCount: number;
  targetCalories: number;
  targetProteinG: number;
  avgCalories: number;
  avgProteinG: number;
  avgWaterLiters: number;
  avgCalorieAdherencePct: number | null;
  avgProteinAdherencePct: number | null;
  daysOnCalorieTargetCount: number;
  hasChartData: boolean;
}

export function computeNutritionAdherence(
  mealLogs: MealLogItem[],
  dailyLogsByDate: Record<string, DailyLogEntry>,
  biometrics: BiometricConfig,
  hasBiometricsConfigured: boolean,
  windowDays: 7 | 30,
  refDateStr?: string
): NutritionAdherenceResult {
  const anchor = refDateStr || getTodayLocalDateString();
  const targetCalories = hasBiometricsConfigured ? Math.max(0, biometrics.targetCalories || 0) : 0;
  const targetProteinG = hasBiometricsConfigured ? Math.max(0, biometrics.targetProteinG || 0) : 0;

  const mealsByDate = new Map<string, MealLogItem[]>();
  for (const m of mealLogs || []) {
    const d = getLocalDateString(m.dateTime);
    if (!d) continue;
    const list = mealsByDate.get(d);
    if (list) list.push(m);
    else mealsByDate.set(d, [m]);
  }

  const days: NutritionAdherenceDay[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    const dateStr = i === 0 ? anchor : shiftDate(anchor, -i);
    const dayMeals = mealsByDate.get(dateStr) || [];
    const dailyEntry = dailyLogsByDate?.[dateStr];

    let calories = 0;
    let protein = 0;
    let carbs = 0;
    let fats = 0;

    for (const m of dayMeals) {
      calories += m.calories || 0;
      protein += m.protein || 0;
      carbs += m.carbs || 0;
      fats += m.fats || 0;
    }

    const roundedCal = Math.round(calories);
    const roundedProt = Math.round(protein * 10) / 10;
    const waterLiters = Math.round((dailyEntry?.waterLiters ?? 0) * 100) / 100;
    const fastingDeclared = Boolean(dailyEntry?.fastingDeclared);
    const hasData = dayMeals.length > 0 || fastingDeclared;

    const calorieAdherencePct =
      hasData && targetCalories > 0 ? Math.round((roundedCal / targetCalories) * 100) : null;
    const proteinAdherencePct =
      hasData && targetProteinG > 0 ? Math.round((roundedProt / targetProteinG) * 100) : null;

    const [, mm, dd] = dateStr.split('-');
    days.push({
      dateStr,
      labelShort: `${dd}/${mm}`,
      calories: roundedCal,
      protein: roundedProt,
      carbs: Math.round(carbs * 10) / 10,
      fats: Math.round(fats * 10) / 10,
      waterLiters,
      mealCount: dayMeals.length,
      fastingDeclared,
      hasData,
      calorieAdherencePct,
      proteinAdherencePct,
    });
  }

  const activeDays = days.filter(d => d.hasData);
  const loggedDaysCount = activeDays.length;

  const avgCalories =
    loggedDaysCount > 0
      ? Math.round(activeDays.reduce((sum, d) => sum + d.calories, 0) / loggedDaysCount)
      : 0;
  const avgProteinG =
    loggedDaysCount > 0
      ? Math.round((activeDays.reduce((sum, d) => sum + d.protein, 0) / loggedDaysCount) * 10) / 10
      : 0;

  const waterDays = days.filter(d => d.hasData || d.waterLiters > 0);
  const avgWaterLiters =
    waterDays.length > 0
      ? Math.round((waterDays.reduce((sum, d) => sum + d.waterLiters, 0) / waterDays.length) * 100) / 100
      : 0;

  const avgCalorieAdherencePct =
    loggedDaysCount > 0 && targetCalories > 0 ? Math.round((avgCalories / targetCalories) * 100) : null;
  const avgProteinAdherencePct =
    loggedDaysCount > 0 && targetProteinG > 0 ? Math.round((avgProteinG / targetProteinG) * 100) : null;

  const daysOnCalorieTargetCount =
    targetCalories > 0
      ? activeDays.filter(d => Math.abs(d.calories - targetCalories) <= targetCalories * 0.15).length
      : 0;

  return {
    windowDays,
    days,
    loggedDaysCount,
    targetCalories,
    targetProteinG,
    avgCalories,
    avgProteinG,
    avgWaterLiters,
    avgCalorieAdherencePct,
    avgProteinAdherencePct,
    daysOnCalorieTargetCount,
    hasChartData: loggedDaysCount >= 2,
  };
}

export interface NextRoutineDayInfo {
  routine: WorkoutRoutine | null;
  nextDay: RoutineDay | null;
  nextDayIndex: number;
  totalDays: number;
  lastCompletedDayName: string | null;
}

export function computeNextRoutineDay(
  activeRoutine: WorkoutRoutine | null,
  executedWorkoutsHistory: ExecutedWorkout[]
): NextRoutineDayInfo {
  if (!activeRoutine || !Array.isArray(activeRoutine.days) || activeRoutine.days.length === 0) {
    return {
      routine: activeRoutine,
      nextDay: null,
      nextDayIndex: 0,
      totalDays: 0,
      lastCompletedDayName: null,
    };
  }

  const trainingDays = activeRoutine.days.filter(d => !d.isRestDay);
  const candidateDays = trainingDays.length > 0 ? trainingDays : activeRoutine.days;

  const completedForRoutine = (executedWorkoutsHistory || [])
    .filter(w => w.status === 'completed' && (!w.routineId || w.routineId === activeRoutine.id))
    .slice()
    .sort((a, b) => (b.completedAt || b.startedAt).localeCompare(a.completedAt || a.startedAt));

  const latest = completedForRoutine[0];
  if (!latest) {
    return {
      routine: activeRoutine,
      nextDay: candidateDays[0],
      nextDayIndex: 0,
      totalDays: candidateDays.length,
      lastCompletedDayName: null,
    };
  }

  const lastIdx = candidateDays.findIndex(
    d =>
      (latest.routineDayId && d.id === latest.routineDayId) ||
      (latest.routineDayName && d.name === latest.routineDayName)
  );

  const nextIdx = lastIdx >= 0 ? (lastIdx + 1) % candidateDays.length : 0;
  return {
    routine: activeRoutine,
    nextDay: candidateDays[nextIdx],
    nextDayIndex: nextIdx,
    totalDays: candidateDays.length,
    lastCompletedDayName: latest.routineDayName || null,
  };
}
