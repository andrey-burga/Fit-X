/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Domain Mappers between Main Frontend (`src/types/*`)
 * and Zoho Catalyst Clean-Slate Contracts (`cleanSlateModels.ts`).
 */

import type {
  BiometricLogRecord,
  BiometricsPayload,
  CardioSessionRecord,
  DailyLogRecord,
  EquipmentRequired as CleanEquipmentRequired,
  ExecutedWorkoutRecord,
  GroceryItemRecord,
  MealLogRecord,
  MealPlanRecord,
  MesocycleRecord,
  MuscleGroup as CleanMuscleGroup,
  NotificationRecord,
  PreferencesPayload,
  RecipeRecord,
  UserAccountModel,
  ViewId,
  WorkoutRoutineRecord,
  WorkoutSetRecord,
} from '../api/contracts/cleanSlateModels';
import type {
  BiometricConfig,
  BiometricLogEntry,
  CardioSession,
  DailyLogEntry,
  GroceryDepartment,
  GroceryItem,
  MealLogItem,
  MealMoment,
  MealMomentPartition,
  NavigationPath,
  WorkoutSessionRecord,
} from '../types';
import type {
  AppNotification,
  AthleteGoal,
  AthletePreferences,
  NotificationPreferences,
  UserProfile,
} from '../types/auth';
import type { UserRole } from '../types/admin';
import {
  type DayMealPlan,
  type NutritionDayType,
  type Recipe,
  type RecipeIngredient,
  type WeeklyMealPlan,
  normalizeDayTypeMacroAdjustments,
} from '../types/nutrition';
import type {
  EquipmentRequired,
  ExecutedWorkout,
  LiveExerciseSession,
  LiveWorkoutSet,
  Mesocycle,
  MesocycleBlockDurationWeeks,
  MuscleGroup,
  PlannedExerciseConfig,
  RoutineDay,
  WorkoutRoutine,
  WorkoutSetType,
} from '../types/workout';
import { normalizeMuscleSubgroup } from '../types/training';
import type { MesocycleRoutine } from '../types/mesocycle';
import { getExerciseById } from '../data/exerciseCatalog';
import { getTodayLocalDateString, getWeekStartEnd } from './dateUtils';

export const DEFAULT_AVATAR_URL =
  'https://lh3.googleusercontent.com/aida-public/AB6AXuC3zYYPzD9Eg1BywRiP3hzgyQ9n12VK96fEiziXHs-SE5lgZckF16Ex8AnLcoP5xUVQI23OuQeC85_8rc9LQh3Mno4oDFfLAbBhhd-74a0Ecng6QNtWpExkHXOQK3860qtFG_389p9yG0FUrVX5ddZJNrZijrnRwe_fFwtE2CwikU5Ei4pARC6kHkQUykjTboNxyLz-v-3LFdaY9XK72BdUBEqTBZUv94DHR1WdVYUO';

const CLEAN_MUSCLE_GROUPS: ReadonlySet<CleanMuscleGroup> = new Set([
  'cuadriceps',
  'isquiosurales',
  'gluteos',
  'pantorrillas',
  'aductores_abductores',
  'pectoral',
  'deltoide_anterior',
  'deltoide_lateral',
  'triceps',
  'dorsal_ancho',
  'espalda_alta_trapecio',
  'deltoide_posterior',
  'biceps',
  'antebrazos',
  'core_abdomen',
]);

const CLEAN_EQUIPMENTS: ReadonlySet<CleanEquipmentRequired> = new Set([
  'barra',
  'mancuerna',
  'polea',
  'maquina',
  'peso_corporal',
  'bandas',
]);

const FORBIDDEN_PROFILE_KEYS = new Set([
  'role',
  'roleVersion',
  'sessionEpoch',
  'accountStatus',
  'validAfterSec',
  'uid',
  'pk',
  'sk',
  'email',
  'normalizedEmail',
  'emailVerified',
  'suspendedAt',
  'suspendedBy',
]);

export function toCleanMuscleGroup(group?: string, exerciseName?: string): CleanMuscleGroup {
  const normalized = normalizeMuscleSubgroup(group, exerciseName);
  if (CLEAN_MUSCLE_GROUPS.has(normalized)) {
    return normalized;
  }
  return 'core_abdomen';
}

export function toCleanEquipment(eq?: string): CleanEquipmentRequired {
  if (eq && CLEAN_EQUIPMENTS.has(eq as CleanEquipmentRequired)) {
    return eq as CleanEquipmentRequired;
  }
  if (eq === 'kettlebell') return 'mancuerna';
  return 'barra';
}

export function resolveUserRole(actorOrProfile: Record<string, unknown> | null | undefined): UserRole {
  const role = actorOrProfile?.role;
  if (role === 'superadmin' || role === 'admin' || role === 'nutritionist') return role;
  return 'athlete';
}

export function fromCleanProfile(model: UserAccountModel): UserProfile {
  return {
    id: model.uid,
    name: model.displayName || 'Atleta Vigor',
    email: model.email || '',
    avatarUrl: model.avatarUrl || DEFAULT_AVATAR_URL,
    role: model.profileLabel || 'Atleta Pro',
    location: model.location || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Bogotá (UTC-5)',
    joinedDate: model.createdAt
      ? new Date(model.createdAt).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
      : 'Octubre 2024',
    emailVerified: Boolean(model.emailVerified),
    authProvider: model.authProvider === 'google.com' ? 'google.com' : 'password',
    onboardingCompleted: Boolean(model.onboardingCompleted),
    onboardingStep: typeof model.onboardingStep === 'number' ? model.onboardingStep : 1,
    goal: (model.goal as AthleteGoal | undefined) || 'ganancia_muscular',
    ...(model.accepted_terms_at ? { acceptedTermsAt: model.accepted_terms_at } : {}),
  };
}

export function buildProfileSelfPatch(
  updates: Partial<UserProfile> & { onboardingStep?: number; onboardingCompleted?: boolean }
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  if (typeof updates.name === 'string' && updates.name.trim()) {
    patch.displayName = updates.name.trim().slice(0, 120);
  }
  if (updates.role === 'Atleta Pro' || updates.role === 'Coach' || updates.role === 'Nutricionista') {
    patch.profileLabel = updates.role;
  }
  if (typeof updates.location === 'string') {
    patch.location = updates.location.slice(0, 160);
  }
  if (typeof updates.avatarUrl === 'string') {
    const trimmed = updates.avatarUrl.trim();
    if (trimmed === '' || (trimmed.startsWith('https://') && trimmed.length <= 512)) {
      patch.avatarUrl = trimmed;
    }
  }
  if (typeof updates.goal === 'string' && updates.goal.trim()) {
    patch.goal = updates.goal.trim().slice(0, 80);
  }
  if (typeof updates.onboardingStep === 'number' && Number.isFinite(updates.onboardingStep)) {
    patch.onboardingStep = Math.max(1, Math.min(6, Math.round(updates.onboardingStep)));
  }
  if (typeof updates.onboardingCompleted === 'boolean') {
    patch.onboardingCompleted = updates.onboardingCompleted;
  }

  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_PROFILE_KEYS.has(key)) {
      delete patch[key];
    }
  }

  return patch;
}

export function fromCleanBiometrics(payload: BiometricsPayload): BiometricConfig {
  return {
    weightKg: payload.weightKg,
    heightCm: payload.heightCm,
    bodyFatPct: payload.bodyFatPct,
    age: payload.age,
    ...(payload.sex === 'male' || payload.sex === 'female' ? { sex: payload.sex } : {}),
    palFactor: payload.palFactor,
    targetDeltaKcal: payload.targetDeltaKcal,
    proteinPerKg: payload.proteinPerKg,
    fatPerKg: payload.fatPerKg,
    bmr: payload.bmr,
    tdee: payload.tdee,
    targetCalories: payload.targetCalories,
    targetProteinG: payload.targetProteinG,
    targetFatG: payload.targetFatG,
    targetCarbsG: payload.targetCarbsG,
    ...(payload.dayTypeMacroAdjustments
      ? { dayTypeMacroAdjustments: normalizeDayTypeMacroAdjustments(payload.dayTypeMacroAdjustments) }
      : {}),
    lastAppliedPeriodization: payload.lastAppliedPeriodization,
  };
}

export function toCleanBiometrics(bio: BiometricConfig): BiometricsPayload {
  return {
    weightKg: Math.max(20, Math.min(350, Number(bio.weightKg) || 74.5)),
    heightCm: Math.max(90, Math.min(260, Number(bio.heightCm) || 178)),
    bodyFatPct: Math.max(2, Math.min(70, Number(bio.bodyFatPct) || 15.2)),
    age: Math.max(12, Math.min(120, Math.round(Number(bio.age) || 30))),
    ...(bio.sex === 'male' || bio.sex === 'female' ? { sex: bio.sex } : {}),
    palFactor: Math.max(1.0, Math.min(2.5, Number(bio.palFactor) || 1.55)),
    targetDeltaKcal: Math.max(-2000, Math.min(2000, Math.round(Number(bio.targetDeltaKcal) || 0))),
    proteinPerKg: Math.max(0.5, Math.min(4.5, Number(bio.proteinPerKg) || 2.0)),
    fatPerKg: Math.max(0.3, Math.min(3.0, Number(bio.fatPerKg) || 0.8)),
    bmr: Math.max(500, Math.min(10000, Math.round(Number(bio.bmr) || 1700))),
    tdee: Math.max(500, Math.min(15000, Math.round(Number(bio.tdee) || 2600))),
    targetCalories: Math.max(500, Math.min(15000, Math.round(Number(bio.targetCalories) || 2200))),
    targetProteinG: Math.round(Number(bio.targetProteinG) || 150),
    targetFatG: Math.round(Number(bio.targetFatG) || 60),
    targetCarbsG: Math.max(0, Math.round(Number(bio.targetCarbsG) || 250)),
    ...(bio.dayTypeMacroAdjustments
      ? { dayTypeMacroAdjustments: normalizeDayTypeMacroAdjustments(bio.dayTypeMacroAdjustments) }
      : {}),
    ...(bio.lastAppliedPeriodization
      ? {
          lastAppliedPeriodization: {
            ...bio.lastAppliedPeriodization,
            athleteGoal: bio.lastAppliedPeriodization.athleteGoal as AthleteGoal,
          },
        }
      : {}),
  };
}

export function fromCleanBiometricLog(rec: BiometricLogRecord & Record<string, any>): BiometricLogEntry {
  const fallbackDate = getTodayLocalDateString();
  const rawDate = String(rec.date || rec.recordedAt || fallbackDate).slice(0, 10);
  const weightKg = Math.round(Number(rec.weightKg || 70) * 10) / 10;
  return {
    id: String(rec.id || `biolog_${Date.now()}`),
    date: /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : fallbackDate,
    recordedAt: String(rec.recordedAt || rec.createdAt || new Date().toISOString()),
    weightKg: Number.isFinite(weightKg) ? weightKg : 70,
    ...(typeof rec.bodyFatPct === 'number' && Number.isFinite(rec.bodyFatPct)
      ? { bodyFatPct: Math.round(rec.bodyFatPct * 10) / 10 }
      : {}),
    ...(typeof rec.heightCm === 'number' && Number.isFinite(rec.heightCm)
      ? { heightCm: Math.round(rec.heightCm) }
      : {}),
    ...(typeof rec.notes === 'string' && rec.notes.trim() ? { notes: rec.notes.trim() } : {}),
  };
}

export type ExtendedPreferencesPayload = PreferencesPayload & {
  mealPartition?: MealMomentPartition;
  excludedFoods?: string[];
  dailyWaterLiters?: number;
  longRunGoalKm?: number;
  soundEnabled?: boolean;
  pushEnabled?: boolean;
};

export function toCleanPreferences(
  athletePrefs: AthletePreferences,
  notifPrefs: NotificationPreferences,
  mealPartition?: MealMomentPartition
): ExtendedPreferencesPayload {
  return {
    weightUnit: athletePrefs.weightUnit || 'kg',
    heightUnit: athletePrefs.heightUnit || 'cm',
    timezone: athletePrefs.timezone || 'America/Bogota',
    trainingDaysPerWeek: athletePrefs.trainingDaysPerWeek || athletePrefs.daysPerWeek || 4,
    sessionDurationMinutes: athletePrefs.sessionDurationMinutes || 60,
    trainingExperience: athletePrefs.trainingExperience || 'intermedio',
    availableEquipment: (athletePrefs.availableEquipment || ['barra', 'mancuerna', 'polea', 'maquina', 'peso_corporal'])
      .map(eq => toCleanEquipment(eq)),
    trainingGoal: athletePrefs.trainingGoal || 'hipertrofia',
    muscleFocus: (athletePrefs.muscleFocus || ['pectoral', 'dorsal_ancho', 'cuadriceps', 'deltoide_lateral'])
      .map(mg => toCleanMuscleGroup(mg)),
    mealsPerDay: athletePrefs.mealsPerDay || 4,
    dailyWaterLiters:
      typeof athletePrefs.dailyWaterLiters === 'number' && Number.isFinite(athletePrefs.dailyWaterLiters)
        ? Math.max(1, Math.min(8, Math.round(athletePrefs.dailyWaterLiters * 100) / 100))
        : 3.0,
    ...(typeof athletePrefs.longRunGoalKm === 'number' && Number.isFinite(athletePrefs.longRunGoalKm)
      ? { longRunGoalKm: Math.max(1, Math.min(250, Math.round(athletePrefs.longRunGoalKm * 10) / 10)) }
      : {}),
    dietaryPreference: athletePrefs.dietaryPreference || 'omnivoro',
    onboardingStep: Math.max(1, Math.min(6, athletePrefs.onboardingStep || 1)),
    onboardingCompleted: Boolean(athletePrefs.onboardingCompleted),
    notificationPreferences: {
      mealReminders: Boolean(notifPrefs.mealReminders),
      workoutAlerts: Boolean(notifPrefs.workoutAlerts),
      groceryAlerts: Boolean(notifPrefs.groceryAlerts),
      systemUpdates: Boolean(notifPrefs.systemSync),
    },
    ...(mealPartition ? { mealPartition } : {}),
    ...(athletePrefs.excludedFoods ? { excludedFoods: athletePrefs.excludedFoods } : {}),
    soundEnabled: Boolean(notifPrefs.soundEnabled),
    pushEnabled: Boolean(notifPrefs.pushEnabled),
  };
}

export function fromCleanPreferences(
  raw: PreferencesPayload,
  fallbackAthlete: AthletePreferences,
  fallbackNotif: NotificationPreferences,
  fallbackPartition: MealMomentPartition
): {
  athletePreferences: AthletePreferences;
  notificationPreferences: NotificationPreferences;
  mealPartition: MealMomentPartition;
} {
  const ext = raw as ExtendedPreferencesPayload;
  return {
    athletePreferences: {
      ...fallbackAthlete,
      weightUnit: raw.weightUnit ?? fallbackAthlete.weightUnit,
      heightUnit: raw.heightUnit ?? fallbackAthlete.heightUnit,
      timezone: raw.timezone ?? fallbackAthlete.timezone,
      trainingDaysPerWeek: raw.trainingDaysPerWeek ?? fallbackAthlete.trainingDaysPerWeek,
      sessionDurationMinutes: raw.sessionDurationMinutes ?? fallbackAthlete.sessionDurationMinutes,
      trainingExperience: raw.trainingExperience ?? fallbackAthlete.trainingExperience,
      availableEquipment: Array.isArray(raw.availableEquipment)
        ? raw.availableEquipment
        : fallbackAthlete.availableEquipment,
      trainingGoal: raw.trainingGoal ?? fallbackAthlete.trainingGoal,
      muscleFocus: Array.isArray(raw.muscleFocus) ? raw.muscleFocus : fallbackAthlete.muscleFocus,
      mealsPerDay: raw.mealsPerDay ?? fallbackAthlete.mealsPerDay,
      dailyWaterLiters:
        typeof ext.dailyWaterLiters === 'number' && Number.isFinite(ext.dailyWaterLiters)
          ? ext.dailyWaterLiters
          : fallbackAthlete.dailyWaterLiters ?? 3.0,
      longRunGoalKm:
        typeof ext.longRunGoalKm === 'number' && Number.isFinite(ext.longRunGoalKm)
          ? ext.longRunGoalKm
          : fallbackAthlete.longRunGoalKm ?? 24,
      dietaryPreference: raw.dietaryPreference ?? fallbackAthlete.dietaryPreference,
      excludedFoods: Array.isArray(ext.excludedFoods) ? ext.excludedFoods : fallbackAthlete.excludedFoods,
      onboardingStep: typeof raw.onboardingStep === 'number' ? raw.onboardingStep : fallbackAthlete.onboardingStep,
      onboardingCompleted:
        typeof raw.onboardingCompleted === 'boolean'
          ? raw.onboardingCompleted
          : fallbackAthlete.onboardingCompleted,
    },
    notificationPreferences: {
      ...fallbackNotif,
      mealReminders: raw.notificationPreferences?.mealReminders ?? fallbackNotif.mealReminders,
      workoutAlerts: raw.notificationPreferences?.workoutAlerts ?? fallbackNotif.workoutAlerts,
      groceryAlerts: raw.notificationPreferences?.groceryAlerts ?? fallbackNotif.groceryAlerts,
      systemSync: raw.notificationPreferences?.systemUpdates ?? fallbackNotif.systemSync,
      soundEnabled: typeof ext.soundEnabled === 'boolean' ? ext.soundEnabled : fallbackNotif.soundEnabled,
      pushEnabled: typeof ext.pushEnabled === 'boolean' ? ext.pushEnabled : fallbackNotif.pushEnabled,
    },
    mealPartition: ext.mealPartition ?? fallbackPartition,
  };
}

export function toCleanMealLog(item: Omit<MealLogItem, 'id'> & { id?: string }): Omit<MealLogRecord, 'id'> & { id?: string } {
  const normalizedDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(item.dateTime || '')
    ? item.dateTime.slice(0, 16)
    : `${getTodayLocalDateString()}T12:00`;

  return {
    ...(item.id ? { id: item.id } : {}),
    dateTime: normalizedDateTime,
    moment: item.moment,
    name: (item.title || 'Comida').trim().slice(0, 200),
    description: item.description || '',
    portion: item.portion || '1 porción',
    kcal: Math.max(0, Math.min(10000, Math.round(Number(item.calories) || 0))),
    protein: Math.max(0, Math.min(1000, Math.round((Number(item.protein) || 0) * 10) / 10)),
    carbs: Math.max(0, Math.min(1500, Math.round((Number(item.carbs) || 0) * 10) / 10)),
    fat: Math.max(0, Math.min(1000, Math.round((Number(item.fats) || 0) * 10) / 10)),
    ...(typeof item.fiber === 'number' ? { fiber: item.fiber } : {}),
    source: item.source === 'Plantilla' ? 'Plan' : item.source,
    ...(item.foodId ? { foodId: item.foodId } : {}),
    ...(typeof item.grams === 'number' ? { grams: item.grams } : {}),
    ...(item.recurrence ? { recurrence: item.recurrence } : {}),
    ...(item.status === 'planned' || item.status === 'consumed' ? { status: item.status } : {}),
    ...(item.sourceRuleId ? { sourceRuleId: item.sourceRuleId } : {}),
  };
}

export function fromCleanMealLog(rec: MealLogRecord & { title?: string; calories?: number; fats?: number }): MealLogItem {
  const rawSource = rec.source;
  const source: MealLogItem['source'] =
    rawSource === 'Plan' ? 'Plantilla' : rawSource === 'Receta' ? 'Receta' : 'Manual';

  return {
    id: rec.id,
    dateTime: rec.dateTime,
    moment: rec.moment,
    title: rec.name ?? rec.title ?? 'Comida',
    description: rec.description || '',
    portion: rec.portion || '1 porción',
    calories: rec.kcal ?? rec.calories ?? 0,
    protein: rec.protein ?? 0,
    carbs: rec.carbs ?? 0,
    fats: rec.fat ?? rec.fats ?? 0,
    source,
    verified: true,
    foodId: rec.foodId,
    grams: rec.grams,
    fiber: rec.fiber,
    ...(rec.recurrence ? { recurrence: rec.recurrence } : {}),
    ...(rec.status === 'planned' || rec.status === 'consumed' ? { status: rec.status } : {}),
    ...(rec.sourceRuleId ? { sourceRuleId: rec.sourceRuleId } : {}),
  };
}

export function toCleanDailyLog(entry: DailyLogEntry): DailyLogRecord {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.date || '')
    ? entry.date
    : getTodayLocalDateString();
  const safeDayType: NutritionDayType | undefined =
    entry.dayType === 'base' || entry.dayType === 'strength' || entry.dayType === 'long_run'
      ? entry.dayType
      : undefined;
  const safeDayProfile =
    entry.dayProfile === 'Base' || entry.dayProfile === 'Fuerza' || entry.dayProfile === 'Fondo'
      ? entry.dayProfile
      : undefined;
  return {
    id: safeDate,
    date: safeDate,
    waterLiters: Math.max(0, Math.min(20, Math.round((Number(entry.waterLiters) || 0) * 100) / 100)),
    ...(entry.fastingDeclared !== undefined ? { fastingDeclared: Boolean(entry.fastingDeclared) } : {}),
    ...(safeDayType ? { dayType: safeDayType } : {}),
    ...(safeDayProfile ? { dayProfile: safeDayProfile } : {}),
    ...(typeof entry.notes === 'string' && entry.notes.trim()
      ? { notes: entry.notes.trim().slice(0, 1000) }
      : typeof entry.notes === 'string'
        ? { notes: '' }
        : {}),
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
}

export function fromCleanDailyLog(rec: DailyLogRecord & Record<string, any>): DailyLogEntry {
  const safeDate = String(rec.date || rec.id || '').slice(0, 10) || getTodayLocalDateString();
  const parsedWater = Number(rec.waterLiters);
  const safeDayType: NutritionDayType =
    rec.dayType === 'strength' || rec.dayType === 'long_run' ? rec.dayType : 'base';
  const safeDayProfile =
    rec.dayProfile === 'Base' || rec.dayProfile === 'Fuerza' || rec.dayProfile === 'Fondo'
      ? rec.dayProfile
      : undefined;
  return {
    date: safeDate,
    waterLiters: Number.isFinite(parsedWater) ? Math.max(0, Math.min(20, Math.round(parsedWater * 100) / 100)) : 0,
    ...(typeof rec.fastingDeclared === 'boolean' ? { fastingDeclared: rec.fastingDeclared } : {}),
    dayType: safeDayType,
    ...(safeDayProfile ? { dayProfile: safeDayProfile } : {}),
    ...(typeof rec.notes === 'string' ? { notes: rec.notes } : {}),
    ...(typeof rec.updatedAt === 'string' ? { updatedAt: rec.updatedAt } : {}),
  };
}

export function toCleanGrocery(item: GroceryItem): GroceryItemRecord {
  const normalizedStatus: GroceryItemRecord['status'] =
    item.status === 'completed' ? 'bought' : 'pending';

  return {
    id: item.id,
    name: (item.name || 'Artículo').trim().slice(0, 200),
    quantity: Math.max(0, Math.min(100000, Number(item.quantity) || 0)),
    ...(typeof item.calculatedQuantity === 'number'
      ? { calculatedQuantity: Math.max(0, Math.min(100000, item.calculatedQuantity)) }
      : {}),
    unit: (item.unit || 'unid').trim().slice(0, 40),
    department: item.department || 'verduras',
    status: normalizedStatus,
    origin: item.origin === 'plan' ? 'plan' : 'manual',
    ...(item.planKey ? { planKey: item.planKey } : {}),
    ...(item.foodId ? { foodId: item.foodId } : {}),
    ...(item.recipeSource ? { recipeSource: item.recipeSource } : {}),
    ...(item.notes !== undefined ? { notes: item.notes.slice(0, 500) } : {}),
    ...(item.isCustomized !== undefined ? { isCustomized: Boolean(item.isCustomized) } : {}),
  };
}

export function fromCleanGrocery(rec: GroceryItemRecord): GroceryItem {
  const status: GroceryItem['status'] =
    rec.status === 'bought' || rec.status === 'in_pantry' || rec.status === 'completed'
      ? 'completed'
      : 'pending';

  return {
    id: rec.id,
    name: rec.name,
    quantity: rec.quantity,
    calculatedQuantity: rec.calculatedQuantity,
    unit: rec.unit || 'unid',
    department: (rec.department as GroceryDepartment) || 'verduras',
    status,
    origin: rec.origin,
    planKey: rec.planKey,
    foodId: rec.foodId,
    recipeSource: rec.recipeSource,
    notes: rec.notes,
    isCustomized: rec.isCustomized,
  };
}

export function toCleanRecipe(recipe: Recipe): RecipeRecord {
  const safeIngredients =
    recipe.ingredients.length > 0
      ? recipe.ingredients.map(ing => ({
          foodId: ing.foodId,
          foodName: ing.foodName,
          grams: ing.grams,
          calories: Math.round(ing.nutrients?.calories ?? 0),
          protein: Math.round((ing.nutrients?.protein ?? 0) * 10) / 10,
          carbs: Math.round((ing.nutrients?.carbs ?? 0) * 10) / 10,
          fat: Math.round((ing.nutrients?.fats ?? 0) * 10) / 10,
          fiber: Math.round((ing.nutrients?.fiber ?? 0) * 10) / 10,
          ...(ing.preparationState ? { preparationState: ing.preparationState } : {}),
          ...(typeof ing.sourceFdcId === 'number' ? { sourceFdcId: ing.sourceFdcId } : {}),
          ...(ing.isCustom !== undefined ? { isCustom: Boolean(ing.isCustom) } : {}),
        }))
      : [
          {
            foodId: 'ing_default',
            foodName: recipe.name,
            grams: 100,
            calories: Math.round(recipe.totalNutrients?.calories ?? 0),
            protein: Math.round((recipe.totalNutrients?.protein ?? 0) * 10) / 10,
            carbs: Math.round((recipe.totalNutrients?.carbs ?? 0) * 10) / 10,
            fat: Math.round((recipe.totalNutrients?.fats ?? 0) * 10) / 10,
            fiber: Math.round((recipe.totalNutrients?.fiber ?? 0) * 10) / 10,
            isCustom: true,
          },
        ];

  return {
    id: recipe.id,
    name: (recipe.name || 'Receta').trim().slice(0, 200),
    ...(recipe.description ? { description: recipe.description.trim().slice(0, 1000) } : {}),
    suggestedMoment: recipe.suggestedMoment || 'almuerzo',
    servings: Math.max(1, Number(recipe.servings) || 1),
    prepTimeMinutes: Math.max(1, Number(recipe.prepTimeMinutes) || 15),
    ingredients: safeIngredients,
    totalNutrients: {
      calories: Math.round(recipe.totalNutrients?.calories ?? 0),
      protein: Math.round((recipe.totalNutrients?.protein ?? 0) * 10) / 10,
      carbs: Math.round((recipe.totalNutrients?.carbs ?? 0) * 10) / 10,
      fat: Math.round((recipe.totalNutrients?.fats ?? 0) * 10) / 10,
      fiber: Math.round((recipe.totalNutrients?.fiber ?? 0) * 10) / 10,
    },
    ...(recipe.instructions ? { instructions: recipe.instructions } : {}),
    ...(recipe.imageUrl && recipe.imageUrl.startsWith('https://') ? { imageUrl: recipe.imageUrl } : {}),
    ...(recipe.isCustom !== undefined ? { isCustom: Boolean(recipe.isCustom) } : {}),
    ...(recipe.createdAt ? { createdAt: recipe.createdAt } : {}),
    updatedAt: recipe.updatedAt || new Date().toISOString(),
  };
}

export function fromCleanRecipe(rec: RecipeRecord, userId?: string): Recipe {
  const ingredients: RecipeIngredient[] = (rec.ingredients || []).map((ing: any) => {
    const calories = ing.nutrients?.calories ?? ing.calories ?? 0;
    const protein = ing.nutrients?.protein ?? ing.protein ?? 0;
    const carbs = ing.nutrients?.carbs ?? ing.carbs ?? 0;
    const fats = ing.nutrients?.fats ?? ing.fat ?? 0;
    const fiber = ing.nutrients?.fiber ?? ing.fiber ?? 0;
    return {
      foodId: ing.foodId,
      foodName: ing.foodName,
      grams: ing.grams,
      preparationState: ing.preparationState,
      sourceFdcId: ing.sourceFdcId ?? 0,
      isCustom: Boolean(ing.isCustom),
      nutrients: {
        calories,
        protein,
        carbs,
        fats,
        fiber,
      },
    };
  });

  const tot: any = rec.totalNutrients || {};
  return {
    id: rec.id,
    userId,
    name: rec.name,
    description: rec.description || '',
    suggestedMoment: rec.suggestedMoment || 'almuerzo',
    servings: rec.servings || 1,
    prepTimeMinutes: rec.prepTimeMinutes ?? 15,
    ingredients,
    totalNutrients: {
      calories: tot.calories ?? 0,
      protein: tot.protein ?? 0,
      carbs: tot.carbs ?? 0,
      fats: tot.fats ?? tot.fat ?? 0,
      fiber: tot.fiber ?? 0,
    },
    instructions: rec.instructions,
    imageUrl: rec.imageUrl,
    isCustom: rec.isCustom ?? true,
    createdAt: (rec as any).createdAt || rec.updatedAt || new Date().toISOString(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

export function toCleanMealPlan(plan: WeeklyMealPlan): MealPlanRecord {
  const mappedDays: Record<string, MealPlanRecord['days'][string]> = {};

  for (const [dateKey, day] of Object.entries(plan.days || {})) {
    const mappedMeals: MealPlanRecord['days'][string]['meals'] = {};
    for (const [momentKey, slot] of Object.entries(day.meals || {})) {
      if (!slot) continue;
      const normalizedItems = Array.isArray(slot.items) && slot.items.length > 0
        ? slot.items.map(item =>
            item.kind === 'recipe'
              ? {
                  id: item.id,
                  kind: 'recipe' as const,
                  recipeId: item.recipeId,
                  ...(item.recipeName ? { recipeName: item.recipeName } : {}),
                  portions: item.portions > 0 ? item.portions : 1,
                  ...(typeof item.calories === 'number' ? { calories: item.calories } : {}),
                  ...(typeof item.protein === 'number' ? { protein: item.protein } : {}),
                  ...(typeof item.carbs === 'number' ? { carbs: item.carbs } : {}),
                  ...(typeof item.fats === 'number' ? { fats: item.fats } : {}),
                }
              : {
                  id: item.id,
                  kind: 'food' as const,
                  foodId: item.foodId,
                  foodName: item.foodName,
                  grams: item.grams > 0 ? item.grams : 100,
                  calories: item.calories || 0,
                  proteinG: item.proteinG || 0,
                  carbsG: item.carbsG || 0,
                  fatsG: item.fatsG || 0,
                }
          )
        : slot.recipeId
          ? [
              {
                id: `legacy_${slot.recipeId}`,
                kind: 'recipe' as const,
                recipeId: slot.recipeId,
                recipeName: slot.recipeName,
                portions: slot.servings && slot.servings > 0 ? slot.servings : 1,
                calories: slot.calories,
                protein: slot.protein,
                carbs: slot.carbs,
                fats: slot.fats,
              },
            ]
          : undefined;

      mappedMeals[momentKey as MealMoment] = {
        ...(normalizedItems && normalizedItems.length > 0 ? { items: normalizedItems } : {}),
        ...(slot.recipeId ? { recipeId: slot.recipeId } : {}),
        recipeName: slot.recipeName,
        calories: slot.calories,
        protein: slot.protein,
        carbs: slot.carbs,
        fat: slot.fats,
        servings: slot.servings && slot.servings > 0 ? slot.servings : 1,
        ...(slot.imageUrl && slot.imageUrl.startsWith('https://') ? { imageUrl: slot.imageUrl } : {}),
        ...(typeof slot.prepTimeMinutes === 'number' ? { prepTimeMinutes: slot.prepTimeMinutes } : {}),
        ...(Array.isArray(slot.ingredients) && slot.ingredients.length > 0
          ? {
              ingredients: slot.ingredients.map(ing => ({
                foodId: ing.foodId,
                foodName: ing.foodName,
                grams: ing.grams,
                ...(ing.state ? { state: ing.state } : {}),
                ...(ing.nutrients ? { nutrients: ing.nutrients } : {}),
              })),
            }
          : {}),
      };
    }

    mappedDays[dateKey] = {
      date: day.date,
      dayLabel: day.dayLabel,
      ...(day.dayType ? { dayType: day.dayType } : {}),
      ...(day.dayProfile ? { dayProfile: day.dayProfile } : {}),
      meals: mappedMeals,
    };
  }

  return {
    weekStart: plan.weekStart,
    weekEnd: plan.weekEnd,
    label: plan.label,
    days: mappedDays,
    updatedAt: plan.updatedAt || new Date().toISOString(),
  };
}

export function fromCleanMealPlan(
  rec: MealPlanRecord,
  userId: string,
  recipes: Recipe[]
): WeeklyMealPlan {
  const recipeMap = new Map(recipes.map(r => [r.id, r]));
  const mappedDays: Record<string, DayMealPlan> = {};

  for (const [dateKey, day] of Object.entries(rec.days || {})) {
    const mappedMeals: DayMealPlan['meals'] = {};
    for (const [momentKey, slot] of Object.entries(day.meals || {})) {
      if (!slot) continue;
      const s = slot as any;
      const linkedRecipe = s.recipeId ? recipeMap.get(s.recipeId) : undefined;
      const slotServings = s.servings || 1;
      const baseServings = linkedRecipe && linkedRecipe.servings > 0 ? linkedRecipe.servings : 1;
      const scale = slotServings / baseServings;

      const adaptedItems =
        Array.isArray(s.items) && s.items.length > 0
          ? s.items.map((item: any, idx: number) => {
              if (item?.kind === 'food') {
                return {
                  id: item.id || `food_${idx}_${item.foodId}`,
                  kind: 'food' as const,
                  foodId: String(item.foodId || ''),
                  foodName: String(item.foodName || 'Alimento'),
                  grams: Number(item.grams) > 0 ? Number(item.grams) : 100,
                  calories: Number(item.calories) || 0,
                  proteinG: Number(item.proteinG) || 0,
                  carbsG: Number(item.carbsG) || 0,
                  fatsG: Number(item.fatsG) || 0,
                };
              }
              const itemRecipe = item?.recipeId ? recipeMap.get(item.recipeId) : undefined;
              const portions = Number(item?.portions) > 0 ? Number(item.portions) : 1;
              const itemScale = itemRecipe ? portions / Math.max(1, itemRecipe.servings || 1) : 1;
              return {
                id: item?.id || `rec_${idx}_${item?.recipeId || 'item'}`,
                kind: 'recipe' as const,
                recipeId: String(item?.recipeId || ''),
                recipeName: item?.recipeName || itemRecipe?.name || 'Receta',
                portions,
                calories:
                  typeof item?.calories === 'number'
                    ? item.calories
                    : itemRecipe
                      ? Math.round((itemRecipe.totalNutrients.calories || 0) * itemScale)
                      : 0,
                protein:
                  typeof item?.protein === 'number'
                    ? item.protein
                    : itemRecipe
                      ? Math.round((itemRecipe.totalNutrients.protein || 0) * itemScale * 10) / 10
                      : 0,
                carbs:
                  typeof item?.carbs === 'number'
                    ? item.carbs
                    : itemRecipe
                      ? Math.round((itemRecipe.totalNutrients.carbs || 0) * itemScale * 10) / 10
                      : 0,
                fats:
                  typeof item?.fats === 'number'
                    ? item.fats
                    : itemRecipe
                      ? Math.round((itemRecipe.totalNutrients.fats || 0) * itemScale * 10) / 10
                      : 0,
              };
            })
          : s.recipeId
            ? [
                {
                  id: `legacy_${s.recipeId}`,
                  kind: 'recipe' as const,
                  recipeId: String(s.recipeId),
                  recipeName: s.recipeName || linkedRecipe?.name || 'Receta',
                  portions: slotServings,
                  calories: s.calories ?? 0,
                  protein: s.protein ?? 0,
                  carbs: s.carbs ?? 0,
                  fats: s.fats ?? s.fat ?? 0,
                },
              ]
            : [];

      const firstRecipeItem = adaptedItems.find((it: any) => it.kind === 'recipe');

      mappedMeals[momentKey as MealMoment] = {
        items: adaptedItems,
        ...(s.recipeId || firstRecipeItem?.recipeId
          ? { recipeId: s.recipeId || firstRecipeItem?.recipeId }
          : {}),
        recipeName:
          s.recipeName ||
          adaptedItems
            .map((it: any) => (it.kind === 'recipe' ? it.recipeName : it.foodName))
            .join(' + ') ||
          'Comida planificada',
        calories: s.calories ?? 0,
        protein: s.protein ?? 0,
        carbs: s.carbs ?? 0,
        fats: s.fats ?? s.fat ?? 0,
        servings: slotServings,
        imageUrl: s.imageUrl ?? linkedRecipe?.imageUrl,
        prepTimeMinutes: s.prepTimeMinutes ?? linkedRecipe?.prepTimeMinutes,
        ingredients:
          s.ingredients ??
          linkedRecipe?.ingredients.map(ing => ({
            foodId: ing.foodId,
            foodName: ing.foodName,
            grams: Math.round(ing.grams * scale * 10) / 10,
            state: ing.preparationState,
            nutrients: ing.nutrients
              ? {
                  calories: Math.round((ing.nutrients.calories || 0) * scale),
                  protein: Math.round((ing.nutrients.protein || 0) * scale * 10) / 10,
                  carbs: Math.round((ing.nutrients.carbs || 0) * scale * 10) / 10,
                  fats: Math.round((ing.nutrients.fats || 0) * scale * 10) / 10,
                  fiber: Math.round((ing.nutrients.fiber || 0) * scale * 10) / 10,
                }
              : undefined,
          })),
      };
    }

    mappedDays[dateKey] = {
      date: day.date,
      dayLabel: day.dayLabel,
      dayType: day.dayType,
      ...(day.dayProfile ? { dayProfile: day.dayProfile } : {}),
      meals: mappedMeals,
    };
  }

  const { weekEnd } = getWeekStartEnd(rec.weekStart);
  return {
    id: (rec as any).id || `plan_${rec.weekStart.replace(/-/g, '_')}`,
    userId,
    weekStart: rec.weekStart,
    weekEnd: rec.weekEnd || weekEnd,
    label: rec.label || `Semana ${rec.weekStart}`,
    days: mappedDays,
    createdAt: (rec as any).createdAt || rec.updatedAt || new Date().toISOString(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

function toCleanRoutineDays(days: RoutineDay[]): WorkoutRoutineRecord['days'] {
  return (days || []).map(day => ({
    id: day.id,
    name: day.name,
    shortName: day.shortName,
    ...(day.dayOfWeek ? { dayOfWeek: day.dayOfWeek } : {}),
    focusDescription: day.focusDescription || '',
    ...(day.isRestDay !== undefined ? { isRestDay: Boolean(day.isRestDay) } : {}),
    exercises: (day.exercises || []).map((cfg, idx) => {
      const catItem = getExerciseById(cfg.exerciseId);
      return {
        id: cfg.id,
        exerciseId: cfg.exerciseId,
        exerciseName: catItem?.name || cfg.exerciseName || cfg.exerciseId,
        muscleGroup: toCleanMuscleGroup(
          catItem?.muscleGroup || cfg.muscleGroup,
          catItem?.name || cfg.exerciseName
        ),
        equipment: toCleanEquipment(catItem?.equipment || cfg.equipment),
        ...(cfg.trackingMode || catItem?.trackingMode
          ? { trackingMode: cfg.trackingMode || catItem?.trackingMode }
          : {}),
        orderIndex: typeof cfg.orderIndex === 'number' ? cfg.orderIndex : idx + 1,
        sets: Math.max(1, Number(cfg.sets) || 3),
        repsMin: Math.max(1, Number(cfg.repsMin) || 8),
        repsMax: Math.max(1, Number(cfg.repsMax) || 12),
        targetRir: Math.max(0, Math.min(10, Number(cfg.targetRir ?? 2))),
        targetWeightKg: Math.max(0, Number(cfg.targetWeightKg ?? 0)),
        restSeconds: Math.max(0, Number(cfg.restSeconds ?? 90)),
        ...(cfg.tempo ? { tempo: cfg.tempo } : {}),
        ...(cfg.notes ? { notes: cfg.notes } : {}),
      };
    }),
  }));
}

function fromCleanRoutineDays(days: WorkoutRoutineRecord['days']): RoutineDay[] {
  return (days || []).map((day: any) => ({
    id: day.id,
    name: day.name,
    shortName: day.shortName,
    dayOfWeek: day.dayOfWeek,
    focusDescription: day.focusDescription,
    isRestDay: day.isRestDay,
    exercises: (day.exercises || []).map((cfg: any, idx: number): PlannedExerciseConfig => {
      const catItem = getExerciseById(cfg.exerciseId);
      const resolvedName = cfg.exerciseName || catItem?.name || cfg.exerciseId;
      return {
        id: cfg.id,
        exerciseId: cfg.exerciseId,
        ...(cfg.exerciseName ? { exerciseName: cfg.exerciseName } : {}),
        ...(cfg.muscleGroup || catItem?.muscleGroup
          ? { muscleGroup: normalizeMuscleSubgroup(catItem?.muscleGroup || cfg.muscleGroup, resolvedName) }
          : {}),
        ...(cfg.equipment ? { equipment: cfg.equipment } : {}),
        ...(cfg.trackingMode || catItem?.trackingMode
          ? { trackingMode: cfg.trackingMode || catItem?.trackingMode }
          : {}),
      orderIndex: typeof cfg.orderIndex === 'number' ? cfg.orderIndex : idx + 1,
      sets: cfg.sets ?? 3,
      repsMin: cfg.repsMin ?? 8,
      repsMax: cfg.repsMax ?? 10,
      targetRir: cfg.targetRir ?? 2,
      targetWeightKg: cfg.targetWeightKg ?? 0,
      restSeconds: cfg.restSeconds ?? 90,
      tempo: cfg.tempo ?? '2-0-1-0',
      notes: cfg.notes ?? '',
      };
    }),
  }));
}

export function toCleanWorkoutRoutine(routine: WorkoutRoutine | MesocycleRoutine): WorkoutRoutineRecord {
  const meso = routine as Partial<MesocycleRoutine>;
  const durationWeeksRaw = meso.mesocycleConfig?.durationWeeks;
  const durationWeeks: 4 | 6 | 8 = durationWeeksRaw === 6 || durationWeeksRaw === 8 ? durationWeeksRaw : 4;
  const activeFlag = Boolean(routine.isActive ?? routine.isDefault);

  const base: WorkoutRoutineRecord = {
    id: routine.id,
    name: (routine.name || 'Rutina').trim().slice(0, 200),
    description: routine.description || '',
    goal: routine.goal || 'hipertrofia',
    frequencyDays: Math.max(1, Number(routine.frequencyDays) || 4),
    isActive: activeFlag,
    isDefault: activeFlag,
    ...(routine.sourceTemplateId ? { sourceTemplateId: routine.sourceTemplateId } : {}),
    days: toCleanRoutineDays(routine.days),
    ...(routine.createdAt ? { createdAt: routine.createdAt } : {}),
    updatedAt: routine.updatedAt || new Date().toISOString(),
  };

  if (meso.isMesocycle && meso.mesocycleConfig) {
    base.isMesocycle = true;
    base.mesocycleConfig = {
      durationWeeks,
      splitName: meso.mesocycleConfig.splitStructureName || 'Personalizado',
      includeDeloadWeek: Boolean(meso.mesocycleConfig.hasDeloadWeek),
      currentWeek: meso.mesocycleConfig.currentWeek || 1,
      weeks: (meso.mesocycleConfig.weeks || []).map(w => ({
        weekNumber: w.weekNumber,
        name: w.name,
        isDeload: Boolean(w.isDeload),
        volumeMultiplier: w.volumeMultiplier,
        intensityRirTarget: w.intensityRirTarget,
        days: toCleanRoutineDays(w.days),
      })),
    };
  }

  return base;
}

export function fromCleanWorkoutRoutine(
  rec: WorkoutRoutineRecord & Record<string, any>,
  userId: string
): WorkoutRoutine | MesocycleRoutine {
  const activeFlag = Boolean(rec.isActive ?? rec.isDefault);
  const base: WorkoutRoutine = {
    id: rec.id,
    userId,
    name: rec.name,
    description: rec.description || '',
    goal: rec.goal || 'hipertrofia',
    frequencyDays: rec.frequencyDays || 4,
    days: fromCleanRoutineDays(rec.days || []),
    isActive: activeFlag,
    isDefault: activeFlag,
    sourceTemplateId: rec.sourceTemplateId,
    createdAt: rec.createdAt || rec.updatedAt || new Date().toISOString(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };

  if (rec.isMesocycle && rec.mesocycleConfig) {
    const mc = rec.mesocycleConfig as Record<string, any>;
    const mesoResult: MesocycleRoutine = {
      ...base,
      isMesocycle: true,
      mesocycleConfig: {
        durationWeeks: mc.durationWeeks || 4,
        splitStructure: mc.splitStructure || 'torso_pierna_4d',
        splitStructureName: mc.splitStructureName || mc.splitName || 'Mesociclo',
        athleteGoal: mc.athleteGoal || base.goal,
        experience: mc.experience || 'intermedio',
        targetSessionDurationMinutes: mc.targetSessionDurationMinutes || 60,
        availableEquipment: mc.availableEquipment || ['barra', 'mancuerna', 'polea', 'maquina'],
        musclePriorities: mc.musclePriorities,
        hasDeloadWeek: mc.hasDeloadWeek ?? mc.includeDeloadWeek ?? true,
        deloadWeekIndex: mc.deloadWeekIndex,
        currentWeek: mc.currentWeek || 1,
        weeks: (mc.weeks || []).map((w: any) => ({
          weekNumber: w.weekNumber,
          name: w.name,
          focus: w.focus || (w.isDeload ? 'Descarga activa' : 'Progresión'),
          isDeload: Boolean(w.isDeload),
          volumeMultiplier: w.volumeMultiplier ?? 1,
          intensityRirTarget: w.intensityRirTarget ?? 2,
          loadIncrementStrategy: w.loadIncrementStrategy || (w.isDeload ? 'deload_recovery' : 'reps_progression'),
          days: fromCleanRoutineDays(w.days || []),
          actualVolumeReductionPct: w.actualVolumeReductionPct,
        })),
        completedSessions: Array.isArray(mc.completedSessions) ? mc.completedSessions : [],
      },
    };
    return mesoResult;
  }

  return base;
}

export function toCleanMesocycle(meso: Mesocycle): MesocycleRecord {
  const validDuration: MesocycleBlockDurationWeeks =
    meso.durationWeeks === 4 || meso.durationWeeks === 5 || meso.durationWeeks === 6 || meso.durationWeeks === 8
      ? meso.durationWeeks
      : 4;
  return {
    id: meso.id,
    name: meso.name.trim(),
    ...(meso.routineId ? { routineId: meso.routineId } : {}),
    goal: meso.goal,
    startDate: meso.startDate,
    durationWeeks: validDuration,
    status: meso.status,
    ...(meso.isDeloadWeek !== undefined ? { isDeloadWeek: Boolean(meso.isDeloadWeek) } : {}),
    ...(meso.notes?.trim() ? { notes: meso.notes.trim() } : {}),
    createdAt: meso.createdAt,
    updatedAt: meso.updatedAt,
  };
}

export function fromCleanMesocycle(rec: MesocycleRecord, userId?: string): Mesocycle {
  const durationNum = Number(rec.durationWeeks);
  const durationWeeks: MesocycleBlockDurationWeeks =
    durationNum === 4 || durationNum === 5 || durationNum === 6 || durationNum === 8
      ? durationNum
      : 4;
  const nowIso = new Date().toISOString();
  return {
    id: rec.id,
    userId,
    name: rec.name || 'Bloque de entrenamiento',
    routineId: rec.routineId || undefined,
    goal:
      rec.goal === 'hypertrophy' ||
      rec.goal === 'strength' ||
      rec.goal === 'cut_maintenance' ||
      rec.goal === 'recomp'
        ? rec.goal
        : 'hypertrophy',
    startDate: rec.startDate || nowIso.slice(0, 10),
    durationWeeks,
    status:
      rec.status === 'active' || rec.status === 'paused' || rec.status === 'completed'
        ? rec.status
        : 'active',
    isDeloadWeek: Boolean(rec.isDeloadWeek),
    notes: rec.notes || undefined,
    createdAt: rec.createdAt || nowIso,
    updatedAt: rec.updatedAt || nowIso,
  };
}

export function toCleanExercisesSnapshot(
  exercises: LiveExerciseSession[]
): ExecutedWorkoutRecord['exercisesSnapshot'] {
  return exercises.map(ex => {
    const firstSet = ex.sets[0];
    return {
      exerciseId: ex.exerciseId,
      exerciseName: ex.exerciseName,
      muscleGroup: toCleanMuscleGroup(ex.muscleGroup, ex.exerciseName),
      equipment: toCleanEquipment(ex.equipment),
      targetRepsMin: firstSet?.targetRepsMin ?? 8,
      targetRepsMax: firstSet?.targetRepsMax ?? 10,
      targetRir: firstSet?.targetRir ?? 2,
      targetWeightKg: firstSet?.weightKg ?? 60,
      plannedSets: Math.max(1, ex.sets.length),
    };
  });
}

export function fromCleanExecutedWorkout(
  rec: ExecutedWorkoutRecord & Record<string, any>,
  allSets: WorkoutSetRecord[],
  userId: string
): ExecutedWorkout {
  const workoutSets = allSets.filter(s => s.executedWorkoutId === rec.id);

  const exercisesSnapshot: LiveExerciseSession[] = (rec.exercisesSnapshot || []).map(
    (snap: any, idx: number) => {
      // If snapshot already has embedded sets (legacy shape), keep them; otherwise reconstruct from workoutSets
      if (Array.isArray(snap.sets) && snap.sets.length > 0 && 'completed' in snap.sets[0]) {
        return snap as LiveExerciseSession;
      }

      const exCatalog = getExerciseById(snap.exerciseId);
      const matchingSets = workoutSets
        .filter(s => s.exerciseId === snap.exerciseId)
        .sort((a, b) => a.setNumber - b.setNumber);

      const plannedCount = Math.max(matchingSets.length, snap.plannedSets ?? 3);
      const builtSets: LiveWorkoutSet[] = [];

      for (let i = 0; i < plannedCount; i++) {
        const matched = matchingSets[i];
        if (matched) {
          builtSets.push({
            id: matched.id,
            setNumber: matched.setNumber,
            type: matched.type as WorkoutSetType,
            targetRepsMin: snap.targetRepsMin ?? 8,
            targetRepsMax: snap.targetRepsMax ?? 10,
            targetRir: snap.targetRir ?? 2,
            weightKg: matched.weightKg,
            reps: matched.reps,
            rir: matched.rir,
            completed: Boolean(matched.completed),
            estimated1RM: matched.estimated1RM,
            completedAt: matched.completedAt,
          });
        } else {
          builtSets.push({
            id: `set_init_${rec.id}_${idx}_${i + 1}`,
            setNumber: i + 1,
            type: 'effective',
            targetRepsMin: snap.targetRepsMin ?? 8,
            targetRepsMax: snap.targetRepsMax ?? 10,
            targetRir: snap.targetRir ?? 2,
            weightKg: snap.targetWeightKg ?? 60,
            reps: snap.targetRepsMin ?? 8,
            rir: snap.targetRir ?? 2,
            completed: false,
            estimated1RM: 0,
          });
        }
      }

      return {
        configId: snap.configId || `cfg_${rec.id}_${idx}`,
        exerciseId: snap.exerciseId,
        exerciseName: snap.exerciseName || exCatalog?.name || snap.exerciseId,
        muscleGroup: normalizeMuscleSubgroup(
          snap.muscleGroup || exCatalog?.muscleGroup,
          snap.exerciseName || exCatalog?.name
        ) as MuscleGroup,
        movementPattern: exCatalog?.movementPattern || 'empuje_horizontal',
        equipment: (snap.equipment || exCatalog?.equipment || 'barra') as EquipmentRequired,
        tempo: snap.tempo || '2-0-1-0',
        restSeconds: snap.restSeconds ?? 120,
        notes: snap.notes || '',
        cue: exCatalog?.instructions?.[0] || 'Control excéntrico estricto y técnica consistente.',
        sets: builtSets,
      };
    }
  );

  return {
    id: rec.id,
    userId,
    routineId: rec.routineId,
    routineName: rec.routineName || 'Entrenamiento',
    routineDayId: rec.routineDayId,
    routineDayName: rec.routineDayName || 'Sesión',
    status: rec.status,
    startedAt: rec.startedAt,
    completedAt: rec.completedAt,
    durationSeconds: rec.durationSeconds ?? 0,
    totalTonnageKg: rec.totalTonnageKg ?? 0,
    totalCompletedSets: rec.totalCompletedSets ?? 0,
    totalReps: rec.totalReps ?? 0,
    averageRir: rec.averageRir ?? 0,
    sessionRpe: rec.sessionRpe,
    notes: rec.notes,
    exercisesSnapshot,
  };
}

export function fromCleanWorkoutSet(s: WorkoutSetRecord, userId: string): WorkoutSessionRecord {
  return {
    id: s.id,
    userId,
    exerciseId: s.exerciseId,
    exerciseName: s.exerciseName,
    date: s.completedAt || new Date().toISOString(),
    weightKg: s.weightKg,
    reps: s.reps,
    rir: s.rir,
    estimated1RM: s.estimated1RM,
    completed: Boolean(s.completed),
    createdAt: s.completedAt || new Date().toISOString(),
    executedWorkoutId: s.executedWorkoutId,
    setNumber: s.setNumber,
    setType: s.type,
  };
}

export function toCleanCardioSession(session: Omit<CardioSession, 'id'>): Omit<CardioSessionRecord, 'id'> {
  const rawDate = (session.date || '').trim();
  let isoDate = getTodayLocalDateString();
  if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
    isoDate = rawDate.slice(0, 10);
  } else if (rawDate.toLowerCase().includes('ayer')) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    isoDate = yesterday.toISOString().slice(0, 10);
  }

  const lowerTitle = (session.title || '').toLowerCase();
  const modality: CardioSessionRecord['modality'] =
    session.modality ??
    (lowerTitle.includes('hiit') || lowerTitle.includes('interval') || session.sessionType === 'hiit'
      ? 'hiit'
      : lowerTitle.includes('caminat') || lowerTitle.includes('recuper') || session.sessionType === 'caminata'
        ? 'walk'
        : 'running');

  const protocolType: CardioSessionRecord['protocolType'] =
    modality === 'hiit' || session.sessionType === 'series'
      ? 'hiit'
      : session.sessionType === 'tempo' || lowerTitle.includes('tempo')
        ? 'tempo'
        : modality === 'walk' || lowerTitle.includes('recuper')
          ? 'recovery'
          : 'zone2';

  const durationSeconds =
    typeof session.durationSeconds === 'number' && Number.isFinite(session.durationSeconds) && session.durationSeconds >= 10
      ? Math.round(session.durationSeconds)
      : Math.max(60, Math.round((Number(session.durationMinutes) || 30) * 60));

  const durationMinutes = Number(Math.max(0.1, Math.min(600, durationSeconds / 60)).toFixed(2));

  const distanceKm =
    typeof session.distanceKm === 'number' && Number.isFinite(session.distanceKm) && session.distanceKm > 0
      ? Number(session.distanceKm.toFixed(2))
      : undefined;

  const paceSecPerKm =
    typeof session.paceSecPerKm === 'number' && Number.isFinite(session.paceSecPerKm) && session.paceSecPerKm >= 60
      ? Math.round(session.paceSecPerKm)
      : distanceKm && distanceKm > 0
        ? Math.round(durationSeconds / distanceKm)
        : undefined;

  const avgHeartRate =
    typeof session.avgHr === 'number' && session.avgHr >= 35 && session.avgHr <= 240
      ? Math.round(session.avgHr)
      : undefined;
  const maxHeartRate =
    typeof session.maxHr === 'number' && session.maxHr >= 40 && session.maxHr <= 250
      ? Math.round(session.maxHr)
      : undefined;

  const cleanNotes = (session.notes ?? session.details ?? '').trim().slice(0, 1000);

  return {
    date: isoDate,
    title: (session.title || 'Sesión Running').trim().slice(0, 200),
    protocolType,
    modality,
    ...(session.sessionType ? { sessionType: session.sessionType } : {}),
    ...(distanceKm !== undefined ? { distanceKm } : {}),
    durationMinutes,
    durationSeconds,
    ...(paceSecPerKm !== undefined && paceSecPerKm >= 60 && paceSecPerKm <= 2400 ? { paceSecPerKm } : {}),
    ...(typeof session.rpe === 'number' && session.rpe >= 1 && session.rpe <= 10
      ? { rpe: Math.round(session.rpe) }
      : {}),
    ...(typeof session.rounds === 'number' && session.rounds >= 1 && session.rounds <= 200
      ? { rounds: Math.round(session.rounds) }
      : {}),
    ...(avgHeartRate !== undefined ? { avgHeartRate } : {}),
    ...(maxHeartRate !== undefined ? { maxHeartRate } : {}),
    ...(typeof session.zone2Minutes === 'number'
      ? { zone2Minutes: Math.max(0, Math.min(600, session.zone2Minutes)) }
      : {}),
    ...(typeof session.caloriesBurned === 'number'
      ? { caloriesBurned: Math.max(0, Math.min(10000, Math.round(session.caloriesBurned))) }
      : {}),
    ...(cleanNotes ? { notes: cleanNotes } : {}),
  };
}

export function fromCleanCardioSession(rec: CardioSessionRecord & Record<string, any>): CardioSession {
  const durationSeconds =
    typeof rec.durationSeconds === 'number' && Number.isFinite(rec.durationSeconds) && rec.durationSeconds > 0
      ? Math.round(rec.durationSeconds)
      : Math.max(60, Math.round((rec.durationMinutes || 1) * 60));
  const durationMinutes =
    typeof rec.durationMinutes === 'number' && Number.isFinite(rec.durationMinutes) && rec.durationMinutes > 0
      ? rec.durationMinutes
      : Number((durationSeconds / 60).toFixed(2));
  const distanceKm =
    typeof rec.distanceKm === 'number' && Number.isFinite(rec.distanceKm) && rec.distanceKm > 0
      ? Number(rec.distanceKm.toFixed(2))
      : undefined;
  const paceSecPerKm =
    typeof rec.paceSecPerKm === 'number' && Number.isFinite(rec.paceSecPerKm) && rec.paceSecPerKm > 0
      ? Math.round(rec.paceSecPerKm)
      : distanceKm && distanceKm > 0
        ? Math.round(durationSeconds / distanceKm)
        : undefined;

  const lowerTitle = String(rec.title || '').toLowerCase();
  const modality: CardioSession['modality'] =
    rec.modality === 'running' || rec.modality === 'walk' || rec.modality === 'hiit'
      ? rec.modality
      : rec.protocolType === 'hiit' || lowerTitle.includes('hiit') || lowerTitle.includes('interval')
        ? 'hiit'
        : rec.protocolType === 'recovery' || lowerTitle.includes('caminat') || lowerTitle.includes('recuper')
          ? 'walk'
          : 'running';

  const allowedTypes = new Set<CardioSession['sessionType']>([
    'fondo_largo',
    'rodaje_suave',
    'tempo',
    'series',
    'caminata',
    'hiit',
  ]);
  const sessionType: CardioSession['sessionType'] =
    rec.sessionType && allowedTypes.has(rec.sessionType as CardioSession['sessionType'])
      ? (rec.sessionType as CardioSession['sessionType'])
      : modality === 'hiit'
        ? 'hiit'
        : modality === 'walk'
          ? 'caminata'
          : rec.protocolType === 'tempo'
            ? 'tempo'
            : lowerTitle.includes('fondo')
              ? 'fondo_largo'
              : lowerTitle.includes('serie')
                ? 'series'
                : 'rodaje_suave';

  const notes = (rec.notes || rec.details || '').trim();

  return {
    id: rec.id,
    date: String(rec.date || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
    title: rec.title || 'Sesión Running',
    details: notes || 'Sin notas registradas',
    modality,
    sessionType,
    ...(distanceKm !== undefined ? { distanceKm } : {}),
    durationMinutes,
    durationSeconds,
    ...(paceSecPerKm !== undefined ? { paceSecPerKm } : {}),
    ...(typeof rec.rpe === 'number' ? { rpe: rec.rpe } : {}),
    ...(typeof rec.rounds === 'number' ? { rounds: rec.rounds } : {}),
    ...(notes ? { notes } : {}),
    ...(rec.avgHeartRate !== undefined || rec.avgHr !== undefined ? { avgHr: rec.avgHeartRate ?? rec.avgHr } : {}),
    ...(rec.maxHeartRate !== undefined || rec.maxHr !== undefined ? { maxHr: rec.maxHeartRate ?? rec.maxHr } : {}),
    ...(rec.caloriesBurned !== undefined ? { caloriesBurned: rec.caloriesBurned } : {}),
  };
}

const VIEW_TO_NAV: Partial<Record<ViewId, NavigationPath>> = {
  dashboard: 'dashboard-nutricional',
  'profile-biometrics': 'perfil-atleta',
  'nutrition-log': 'registro-diario',
  'meal-plan': 'menu-semanal',
  'recipes-substitutions': 'menu-semanal',
  'shopping-list': 'lista-de-compras',
  'routines-mesocycle': 'rutina-de-entrenamiento',
  'live-workout': 'registro-de-entrenamiento',
  'training-progress': 'progreso-del-entrenamiento',
  'cardio-hiit': 'cardio-y-hiit',
  notifications: 'guia-y-ajustes',
  'admin-console': 'admin-usuarios',
};

const NAV_TO_VIEW: Partial<Record<NavigationPath, ViewId>> = {
  'dashboard-nutricional': 'dashboard',
  'perfil-atleta': 'profile-biometrics',
  'registro-diario': 'nutrition-log',
  'menu-semanal': 'meal-plan',
  'lista-de-compras': 'shopping-list',
  'rutina-de-entrenamiento': 'routines-mesocycle',
  'registro-de-entrenamiento': 'live-workout',
  'progreso-del-entrenamiento': 'training-progress',
  'cardio-y-hiit': 'cardio-hiit',
  'guia-y-ajustes': 'notifications',
  'admin-usuarios': 'admin-console',
};

export function toCleanActionView(actionPath?: string): ViewId | undefined {
  if (!actionPath) return undefined;
  return NAV_TO_VIEW[actionPath as NavigationPath];
}

export function fromCleanNotification(rec: NotificationRecord & Record<string, any>): AppNotification {
  let timestamp = rec.timestamp || 'Ahora mismo';
  if (!rec.timestamp && rec.createdAt) {
    try {
      timestamp = new Date(rec.createdAt).toLocaleString('es-ES', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      timestamp = rec.createdAt;
    }
  }

  return {
    id: rec.id,
    title: rec.title,
    message: rec.message,
    timestamp,
    category: rec.category || 'sistema',
    read: Boolean(rec.read),
    severity: rec.severity || 'info',
    actionPath: rec.actionPath || (rec.actionView ? VIEW_TO_NAV[rec.actionView] : undefined),
  };
}
