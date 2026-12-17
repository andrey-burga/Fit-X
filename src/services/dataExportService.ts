import {
  BiometricConfig,
  BiometricLogEntry,
  CardioSession,
  DailyLogEntry,
  GroceryItem,
  MealLogItem,
  WorkoutSessionRecord,
} from '../types';
import { AthletePreferences, UserProfile } from '../types/auth';
import { Recipe, WeeklyMealPlan } from '../types/nutrition';
import {
  ExecutedWorkout,
  Mesocycle,
  WorkoutRoutine,
  formatMuscleSubgroupLabel,
  normalizeMuscleSubgroup,
} from '../types/workout';
import { getLocalDateString, getTodayLocalDateString } from './dateUtils';

export interface FullBackupInput {
  currentUser: UserProfile | null;
  biometrics: BiometricConfig;
  athletePreferences: AthletePreferences;
  biometricLogs: BiometricLogEntry[];
  workoutRoutines: WorkoutRoutine[];
  mesocycles: Mesocycle[];
  executedWorkoutsHistory: ExecutedWorkout[];
  workoutHistory: WorkoutSessionRecord[];
  cardioSessions: CardioSession[];
  mealLogs: MealLogItem[];
  dailyLogsByDate: Record<string, DailyLogEntry>;
  recipes: Recipe[];
  mealPlans: Record<string, WeeklyMealPlan>;
  groceries: GroceryItem[];
}

export interface ExportResult {
  filename: string;
  rowCount: number;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value).replace(/\r?\n/g, ' ').trim();
  if (!str) return '';

  // Neutralize spreadsheet formula injection (=, +, -, @, tab, cr) on non-numeric text
  if (/^[=+\-@\t\r]/.test(str) && typeof value !== 'number') {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvContent(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map(row => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Genera el CSV de entrenamientos con una fila por serie efectiva completada.
 */
export function buildWorkoutsEffectiveSetsCsv(executedWorkoutsHistory: ExecutedWorkout[]): {
  csv: string;
  rowCount: number;
} {
  const headers = [
    'fecha',
    'sesion',
    'estado',
    'ejercicio',
    'subgrupo_muscular',
    'serie',
    'peso_kg',
    'repeticiones',
    'rir',
    'notas',
  ];

  const sortedWorkouts = [...executedWorkoutsHistory]
    .filter(w => w.status === 'completed')
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

  const rows: Array<Array<string | number>> = [];

  for (const workout of sortedWorkouts) {
    const fecha = getLocalDateString(workout.startedAt) || workout.startedAt.slice(0, 10);
    const sesion =
      workout.routineDayName && workout.routineName && workout.routineDayName !== workout.routineName
        ? `${workout.routineName} · ${workout.routineDayName}`
        : workout.routineDayName || workout.routineName || 'Sesión';
    const estado = workout.status === 'completed' ? 'completada' : 'cancelada';

    for (const ex of workout.exercisesSnapshot || []) {
      const effectiveSets = (ex.sets || []).filter(s => s.completed && s.type !== 'warmup');
      if (effectiveSets.length === 0) continue;

      const subgroup = formatMuscleSubgroupLabel(
        normalizeMuscleSubgroup(ex.muscleGroup, ex.exerciseName),
        ex.exerciseName
      );
      const notas = ex.notes || workout.notes || '';

      effectiveSets.forEach((set, idx) => {
        rows.push([
          fecha,
          sesion,
          estado,
          ex.exerciseName,
          subgroup,
          set.setNumber || idx + 1,
          Number.isFinite(Number(set.weightKg)) ? Number(set.weightKg) : 0,
          Number.isFinite(Number(set.reps)) ? Number(set.reps) : 0,
          set.rir !== null && set.rir !== undefined && Number.isFinite(Number(set.rir))
            ? Number(set.rir)
            : '',
          notas,
        ]);
      });
    }
  }

  return {
    csv: buildCsvContent(headers, rows),
    rowCount: rows.length,
  };
}

/**
 * Genera el CSV diario de nutrición, peso corporal y cardio.
 */
export function buildNutritionAndBiometricsCsv(input: {
  mealLogs: MealLogItem[];
  dailyLogsByDate: Record<string, DailyLogEntry>;
  biometricLogs: BiometricLogEntry[];
  cardioSessions: CardioSession[];
}): {
  csv: string;
  rowCount: number;
} {
  const headers = [
    'fecha',
    'tipo_dia',
    'calorias',
    'proteina_g',
    'carbos_g',
    'grasas_g',
    'peso_corporal_kg',
    'cardio_km',
  ];

  const allDates = new Set<string>();

  for (const dateKey of Object.keys(input.dailyLogsByDate || {})) {
    const clean = getLocalDateString(dateKey);
    if (clean) allDates.add(clean);
  }
  for (const meal of input.mealLogs || []) {
    const d = getLocalDateString(meal.dateTime);
    if (d) allDates.add(d);
  }
  for (const bio of input.biometricLogs || []) {
    const d = getLocalDateString(bio.date);
    if (d) allDates.add(d);
  }
  for (const cardio of input.cardioSessions || []) {
    const d = getLocalDateString(cardio.date);
    if (d) allDates.add(d);
  }

  const mealsByDate = new Map<
    string,
    { calories: number; protein: number; carbs: number; fats: number }
  >();
  for (const meal of input.mealLogs || []) {
    const d = getLocalDateString(meal.dateTime);
    if (!d) continue;
    const prev = mealsByDate.get(d) || { calories: 0, protein: 0, carbs: 0, fats: 0 };
    prev.calories += Number(meal.calories) || 0;
    prev.protein += Number(meal.protein) || 0;
    prev.carbs += Number(meal.carbs) || 0;
    prev.fats += Number(meal.fats) || 0;
    mealsByDate.set(d, prev);
  }

  const weightByDate = new Map<string, number>();
  for (const bio of input.biometricLogs || []) {
    const d = getLocalDateString(bio.date);
    if (!d) continue;
    if (Number.isFinite(Number(bio.weightKg)) && Number(bio.weightKg) > 0) {
      weightByDate.set(d, Number(bio.weightKg));
    }
  }

  const cardioByDate = new Map<string, number>();
  for (const cardio of input.cardioSessions || []) {
    const d = getLocalDateString(cardio.date);
    if (!d) continue;
    cardioByDate.set(d, (cardioByDate.get(d) || 0) + (Number(cardio.distanceKm) || 0));
  }

  const sortedDates = Array.from(allDates).sort((a, b) => b.localeCompare(a));
  const rows: Array<Array<string | number>> = [];

  for (const date of sortedDates) {
    const dayEntry = input.dailyLogsByDate?.[date];
    const tipoDia = dayEntry?.dayType || '';
    const macros = mealsByDate.get(date) || { calories: 0, protein: 0, carbs: 0, fats: 0 };
    const weight = weightByDate.get(date);
    const cardioKm = cardioByDate.get(date) || 0;

    rows.push([
      date,
      tipoDia,
      Math.round(macros.calories),
      Math.round(macros.protein * 10) / 10,
      Math.round(macros.carbs * 10) / 10,
      Math.round(macros.fats * 10) / 10,
      weight !== undefined ? Math.round(weight * 10) / 10 : '',
      Math.round(cardioKm * 100) / 100,
    ]);
  }

  return {
    csv: buildCsvContent(headers, rows),
    rowCount: rows.length,
  };
}

/**
 * Construye el respaldo JSON completo estrictamente aislado al atleta actual y sin tokens/credenciales.
 */
export function buildFullBackupJson(input: FullBackupInput): string {
  const sanitizedProfile = input.currentUser
    ? {
        id: input.currentUser.id,
        name: input.currentUser.name,
        email: input.currentUser.email,
        role: input.currentUser.role,
        location: input.currentUser.location,
        joinedDate: input.currentUser.joinedDate,
        goal: input.currentUser.goal,
        onboardingCompleted: Boolean(input.currentUser.onboardingCompleted),
      }
    : null;

  const snapshot = {
    app: 'VigorCore',
    schemaVersion: '1.5.0',
    exportedAt: new Date().toISOString(),
    athlete: {
      profile: sanitizedProfile,
      biometrics: input.biometrics,
      preferences: input.athletePreferences,
    },
    training: {
      routines: input.workoutRoutines,
      mesocycles: input.mesocycles,
      executedWorkouts: input.executedWorkoutsHistory,
      legacyWorkoutSessions: input.workoutHistory,
      cardioSessions: input.cardioSessions,
    },
    nutrition: {
      dailyLogsByDate: input.dailyLogsByDate,
      mealLogs: input.mealLogs,
      mealPlans: input.mealPlans,
      recipes: input.recipes,
      groceries: input.groceries,
    },
    biometricLogs: input.biometricLogs,
  };

  return JSON.stringify(snapshot, null, 2);
}

export function exportWorkoutsCsv(executedWorkoutsHistory: ExecutedWorkout[]): ExportResult {
  const today = getTodayLocalDateString();
  const filename = `vigorcore-${today}-entrenamientos.csv`;
  const { csv, rowCount } = buildWorkoutsEffectiveSetsCsv(executedWorkoutsHistory);
  downloadTextFile(filename, csv, 'text/csv;charset=utf-8;');
  return { filename, rowCount };
}

export function exportNutritionAndBiometricsCsv(input: {
  mealLogs: MealLogItem[];
  dailyLogsByDate: Record<string, DailyLogEntry>;
  biometricLogs: BiometricLogEntry[];
  cardioSessions: CardioSession[];
}): ExportResult {
  const today = getTodayLocalDateString();
  const filename = `vigorcore-${today}-nutricion-biometria.csv`;
  const { csv, rowCount } = buildNutritionAndBiometricsCsv(input);
  downloadTextFile(filename, csv, 'text/csv;charset=utf-8;');
  return { filename, rowCount };
}

export function exportFullBackupJson(input: FullBackupInput): ExportResult {
  const today = getTodayLocalDateString();
  const filename = `vigorcore-${today}.json`;
  const json = buildFullBackupJson(input);
  downloadTextFile(filename, json, 'application/json;charset=utf-8;');
  return {
    filename,
    rowCount:
      input.executedWorkoutsHistory.length +
      input.mealLogs.length +
      input.biometricLogs.length +
      input.cardioSessions.length,
  };
}
