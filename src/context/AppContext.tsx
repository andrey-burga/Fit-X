import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef, ReactNode } from 'react';
import {
  NavigationPath,
  AuthStatus,
  isPrivatePath,
  isLegalPath,
  PUBLIC_NAVIGATION_PATHS,
  GroceryItem,
  MealLogItem,
  DailyLogEntry,
  BiometricConfig,
  BiometricLogEntry,
  MealMomentPartition,
  WorkoutExercise,
  WorkoutSessionRecord,
  CardioSession,
  ToastMessage,
  GroceryDepartment,
  MealMoment,
} from '../types';
import {
  FoodItem,
  Recipe,
  WeeklyMealPlan,
  PlannedMealSlot,
  DayMealPlan,
  MealPlanEntryItem,
  MealDayProfile,
  NutritionDayType,
} from '../types/nutrition';
import {
  cloneDayEntries,
  cloneWeekEntries,
  dayProfileToNutritionDayType,
  nutritionDayTypeToDayProfile,
  resolveDayMeals,
} from '../utils/mealPlanResolver';
import { NUTRITION_CATALOG } from '../data/nutritionCatalog';
import {
  mapFoodCategoryToHybridCategory,
  setRuntimeFoodsCatalog,
  toFoodItemFromHybridRecord,
} from '../services/nutritionMath';
import type {
  AiEstimateFoodResult,
  HybridExerciseInput,
  HybridFoodInput,
} from '../api/contracts/repositories';
import {
  TEMPLATE_RECIPES,
  createDefaultWeeklyPlan,
  createEmptyWeeklyPlan,
} from '../data/templateRecipes';
import {
  aggregateWeeklyMealPlan,
  computeIdempotentGrocerySync,
  SyncSummary,
} from '../services/groceryAggregation';
import {
  buildMealSlotFromItems,
  createDirectFoodPlanItem,
  createRecipePlanItem,
  normalizeSlotItems,
  normalizeWeeklyMealPlan,
  resolveMealPlanItemDetails,
} from '../services/mealPlanSlots';
import {
  getLocalDateString,
  getTodayLocalDateString,
  formatSpanishDate,
  getWeekStartEnd,
  shiftDate,
  shiftWeek,
} from '../services/dateUtils';
import {
  WorkoutRoutine,
  PlannedExerciseConfig,
  ExecutedWorkout,
  LiveExerciseSession,
  LiveWorkoutSet,
  WorkoutSetType,
  RoutineDay,
  HybridExerciseRecord,
  Mesocycle,
  MesocycleStatus,
} from '../types/workout';
import type { PerSetProgressionTarget } from '../services/progressionEngine';
import {
  instantiateRoutineFromTemplate,
} from '../data/workoutTemplates';
import {
  calculateEpley1RM,
  calculateSessionTonnage,
  calculateAverageRir,
} from '../utils/workoutCalculations';
import {
  DEFAULT_REST_TIMER_STATE,
  LIVE_SESSION_STORAGE_KEY,
  PersistedRestTimerState,
  clearPersistedRestTimerState,
  computeRestRemainingSeconds,
  computeSessionElapsedSeconds,
  loadPersistedRestTimerState,
  normalizeLiveWorkoutTiming,
  playRestCompletionAlert,
  savePersistedRestTimerState,
} from '../utils/liveTimerUtils';
import {
  EXERCISE_CATALOG,
  getExerciseById,
  setRuntimeExercisesCatalog,
  toEquipmentLabel,
} from '../data/exerciseCatalog';
import { getLastExerciseLift, resolvePlannedExerciseDisplay } from '../utils/workoutHistoryHelpers';
import { createDemoExecutedWorkoutsHistory } from '../data/demoWorkoutsSeed';
import {
  UserProfile,
  AppNotification,
  NotificationPreferences,
  AthletePreferences,
  DEFAULT_ATHLETE_PREFERENCES,
} from '../types/auth';
import { MesocycleRoutine } from '../types/mesocycle';
import {
  sanitizeDurationSeconds,
  sanitizeNumber,
} from '../utils/numberInput';
import {
  enqueueOfflineSet,
  enqueueOfflineWorkout,
  getOfflinePendingSets,
  getOfflinePendingWorkouts,
  migrateLegacyPendingSets,
  removeOfflinePendingSet,
  removeOfflinePendingWorkout,
  syncOfflineSetsForUser,
  syncOfflineWorkoutsForUser,
} from '../services/workoutSyncQueue';
import {
  offlineSyncQueue,
  clearUserQueue,
  clearAllSyncQueues,
  getUserQueueCount,
  type OfflineSyncOperation,
} from '../services/offlineSyncQueue';
import {
  offlineStorage,
  type OfflineUserSnapshot,
  getActiveOfflineUid,
  clearAllOfflineSnapshots,
} from '../services/offlineStorage';
import {
  updateNetworkSyncState,
  resetNetworkSyncState,
  markSyncCompleted,
  registerManualSyncTrigger,
} from '../hooks/useNetworkStatus';
import { UserRole } from '../types/admin';
import {
  authRepo,
  athleteRepo,
  csrfProvider,
  extractSessionUid,
  parseAppRoute,
  CleanSlateRepositoryError,
  ROUTE_CHANGE_EVENT,
  type ParsedAppRoute,
} from '../services/catalystClient';
import {
  DEFAULT_AVATAR_URL,
  buildProfileSelfPatch,
  fromCleanBiometrics,
  fromCleanBiometricLog,
  fromCleanCardioSession,
  fromCleanDailyLog,
  fromCleanExecutedWorkout,
  fromCleanGrocery,
  fromCleanMealLog,
  fromCleanMealPlan,
  fromCleanMesocycle,
  fromCleanNotification,
  fromCleanPreferences,
  fromCleanProfile,
  fromCleanRecipe,
  fromCleanWorkoutRoutine,
  fromCleanWorkoutSet,
  resolveUserRole,
  toCleanActionView,
  toCleanBiometrics,
  toCleanCardioSession,
  toCleanDailyLog,
  toCleanExercisesSnapshot,
  toCleanGrocery,
  toCleanMealLog,
  toCleanMealPlan,
  toCleanMesocycle,
  toCleanMuscleGroup,
  toCleanPreferences,
  toCleanRecipe,
  toCleanWorkoutRoutine,
} from '../services/catalystMappers';
import type {
  BiometricsPayload,
  CardioSessionRecord,
  DailyLogRecord,
  GroceryItemRecord,
  MealLogRecord,
  MesocycleRecord,
  PreferencesPayload,
  UserAccountModel,
} from '../api/contracts/cleanSlateModels';

interface AppContextType {
  currentPath: NavigationPath;
  navigate: (path: NavigationPath) => void;

  // Auth System & RBAC (Increment 7D)
  currentUser: UserProfile | null;
  currentUserRole: UserRole;
  refreshUserClaims: () => Promise<UserRole>;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  lastSyncedAt: string | null;
  authStatus: AuthStatus;
  authError: string | null;
  unverifiedEmail: string | null;
  isLoggingOut: boolean;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  completeCatalystSession: () => Promise<{ success: boolean; error?: string }>;
  loginWithEmail: (
    email: string,
    password: string,
    options?: { onWakingUp?: () => void }
  ) => Promise<{ success: boolean; error?: string; verificationRequired?: boolean }>;
  registerWithInvitation: (input: {
    inviteId: string;
    token: string;
    password: string;
    displayName?: string;
    acceptedTerms: boolean;
  }) => Promise<{ success: boolean; assignedRole?: UserRole; error?: string }>;
  registerWithEmail: (email: string, password: string, fullName: string, role?: 'Atleta Pro' | 'Coach' | 'Nutricionista') => Promise<{ success: boolean; error?: string }>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  checkEmailVerification: () => Promise<{ verified: boolean; error?: string }>;
  sendVerificationEmail: () => Promise<{ success: boolean; error?: string }>;
  startDemoMode: (role?: 'Atleta Pro' | 'Coach' | 'Nutricionista', name?: string, email?: string) => void;
  logout: () => Promise<{ success: boolean; error?: string }>;
  redirectPath: NavigationPath | null;
  setRedirectPath: (path: NavigationPath | null) => void;
  isAuthModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;

  // Template Loader
  loadDemoTemplates: () => Promise<void>;

  // Notification System
  notifications: AppNotification[];
  unreadNotificationCount: number;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  deleteNotification: (id: string) => void;
  notificationPreferences: NotificationPreferences;
  updateNotificationPreferences: (prefs: Partial<NotificationPreferences>) => void;
  requestPushPermission: () => Promise<boolean>;
  sendPushAlert: (title: string, message: string, category: AppNotification['category']) => void;
  isNotificationPanelOpen: boolean;
  openNotificationPanel: () => void;
  closeNotificationPanel: () => void;
  isPreferencesModalOpen: boolean;
  openPreferencesModal: () => void;
  closePreferencesModal: () => void;

  // Athlete Preferences & Onboarding (Increment 7A)
  athletePreferences: AthletePreferences;
  updateAthleteProfile: (updates: Partial<UserProfile>, options?: { silent?: boolean }) => Promise<{ success: boolean; error?: string }>;
  updateAthletePreferences: (updates: Partial<AthletePreferences>, options?: { silent?: boolean }) => Promise<{ success: boolean; error?: string }>;
  saveOnboardingStep: (step: number, partialData?: { profile?: Partial<UserProfile>; preferences?: Partial<AthletePreferences>; biometrics?: Partial<BiometricConfig> }) => Promise<void>;
  completeOnboarding: (data: { profile: Partial<UserProfile>; biometrics: Partial<BiometricConfig>; preferences: Partial<AthletePreferences> }) => Promise<{ success: boolean; error?: string }>;

  // Biometrics & Nutrition Target
  biometrics: BiometricConfig;
  biometricLogs: BiometricLogEntry[];
  updateBiometrics: (
    updates: Partial<BiometricConfig>,
    options?: { silent?: boolean; recordHistory?: boolean; logDate?: string; logNotes?: string }
  ) => Promise<{ success: boolean; error?: string }>;
  recordBiometricLog: (input: {
    date?: string;
    weightKg: number;
    bodyFatPct?: number;
    heightCm?: number;
    notes?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  resetBiometricsToExcel: () => void;
  revertToPreviousBiometrics: () => Promise<boolean>;
  mealPartition: MealMomentPartition;
  updateMealPartition: (updates: Partial<MealMomentPartition>) => void;

  // Grocery List
  groceries: GroceryItem[];
  toggleGroceryStatus: (id: string) => void;
  addGrocery: (item: Omit<GroceryItem, 'id' | 'status'>) => void;
  editGrocery: (id: string, name: string, quantity: number, unit: string, department?: GroceryDepartment, notes?: string) => Promise<void>;
  resetGroceryToPlan: (id: string) => Promise<void>;
  deleteGrocery: (id: string) => void;
  clearCompletedGroceries: () => void;
  regenerateFromMenu: () => void;

  // Meal Logging & Daily Hydration / Notes
  mealLogs: MealLogItem[];
  addMealLog: (item: Omit<MealLogItem, 'id'>) => Promise<MealLogItem | null>;
  updateMealLog: (id: string, updates: Partial<Omit<MealLogItem, 'id'>>) => Promise<boolean>;
  deleteMealLog: (id: string) => Promise<boolean>;
  duplicateMealLog: (id: string, targetDate?: string) => Promise<MealLogItem | null>;
  copyMealsFromPreviousDay: (targetDate: string, momentFilter?: MealMoment) => Promise<number>;
  cloneWeekMealsFromPrevious: (targetWeekStart: string) => Promise<number>;
  dailyLogsByDate: Record<string, DailyLogEntry>;
  setDayWaterLiters: (date: string, liters: number) => Promise<boolean>;
  adjustWaterLiters: (date: string, deltaLiters: number) => Promise<boolean>;
  updateDailyLogMeta: (
    date: string,
    patch: {
      waterLiters?: number;
      fastingDeclared?: boolean;
      dayType?: NutritionDayType;
      dayProfile?: MealDayProfile;
      notes?: string;
    }
  ) => Promise<boolean>;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  selectedDateFormatted: string;
  selectedDaySummary: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
    plannedCalories?: number;
    plannedProtein?: number;
    plannedCarbs?: number;
    plannedFats?: number;
    plannedCount?: number;
    waterLiters: number;
    mealCount: number;
    fastingDeclared?: boolean;
    dayType?: NutritionDayType;
    dayProfile?: MealDayProfile;
    notes?: string;
  };
  todaySummary: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
    plannedCalories?: number;
    plannedProtein?: number;
    plannedCarbs?: number;
    plannedFats?: number;
    plannedCount?: number;
    waterLiters: number;
    mealCount: number;
    fastingDeclared?: boolean;
    dayType?: NutritionDayType;
    dayProfile?: MealDayProfile;
    notes?: string;
  };
  hasBiometricsConfigured: boolean;

  // Modals
  isMealDrawerOpen: boolean;
  mealDrawerMoment?: MealMoment;
  openMealDrawer: (moment?: MealMoment | unknown) => void;
  closeMealDrawer: () => void;
  isWorkoutModalOpen: boolean;
  openWorkoutModal: () => void;
  closeWorkoutModal: () => void;

  // Mobile sidebar
  isMobileSidebarOpen: boolean;
  toggleMobileSidebar: () => void;
  closeMobileSidebar: () => void;

  // Notifications Toast
  toast: ToastMessage | null;
  showToast: (text: string, type?: 'success' | 'info' | 'warning') => void;

  // Cardio & Live Workout
  activeWorkout: WorkoutExercise;
  commitActiveSet: (weight: number, reps: number, rir: number) => void;
  workoutHistory: WorkoutSessionRecord[];
  restTimerSeconds: number;
  restTargetSeconds: number;
  isRestTimerRunning: boolean;
  isRestCompletedAlert: boolean;
  adjustRestTimer: (delta: number) => void;
  resetRestTimer: (customSeconds?: number) => void;
  toggleRestTimer: () => void;
  skipRestTimer: () => void;
  dismissRestCompletedAlert: () => void;
  cardioSessions: CardioSession[];
  addCardioSession: (session: Omit<CardioSession, 'id'>) => Promise<void>;
  updateCardioSession: (id: string, updates: Omit<CardioSession, 'id'>) => Promise<void>;
  deleteCardioSession: (id: string) => Promise<void>;
  deleteExecutedWorkout: (id: string) => Promise<void>;

  // Workout Routines (Increment 6B)
  workoutRoutines: WorkoutRoutine[];
  activeRoutine: WorkoutRoutine | null;
  activeRoutineId: string | null;
  routineSyncStatus: 'synced' | 'saving' | 'error' | 'idle';
  setActiveRoutineId: (id: string) => void;
  activateWorkoutRoutine: (id: string) => Promise<void>;
  createRoutineFromTemplate: (templateId: string, customName?: string) => Promise<string>;
  createCustomRoutine: (routine: Omit<WorkoutRoutine, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  updateWorkoutRoutine: (id: string, updates: Partial<WorkoutRoutine>) => Promise<void>;
  deleteWorkoutRoutine: (id: string) => Promise<void>;
  addExerciseToRoutineDay: (routineId: string, dayId: string, exerciseId: string, config?: Partial<PlannedExerciseConfig>) => Promise<void>;
  removeExerciseFromRoutineDay: (routineId: string, dayId: string, configId: string) => Promise<void>;
  reorderExercisesInRoutineDay: (routineId: string, dayId: string, startIndex: number, endIndex: number) => Promise<void>;
  updateRoutineExerciseConfig: (routineId: string, dayId: string, configId: string, updates: Partial<PlannedExerciseConfig>) => Promise<void>;

  // Mesocycles / Training Blocks (v1.5)
  mesocycles: Mesocycle[];
  activeMesocycle: Mesocycle | null;
  isDeloadWeekActive: boolean;
  toggleDeloadWeek: (enabled?: boolean) => Promise<void>;
  createMesocycle: (
    mesocycle: Omit<Mesocycle, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Mesocycle>;
  updateMesocycle: (
    id: string,
    updates: Partial<Omit<Mesocycle, 'id' | 'userId' | 'createdAt'>>
  ) => Promise<void>;
  setMesocycleStatus: (id: string, status: MesocycleStatus) => Promise<void>;
  deleteMesocycle: (id: string) => Promise<void>;

  // Live Workout Execution Engine (Increment 6C)
  activeLiveWorkout: ExecutedWorkout | null;
  isLiveSessionPaused: boolean;
  executedWorkoutsHistory: ExecutedWorkout[];
  hasRecoveredLiveSession: boolean;
  startLiveWorkout: (routine: WorkoutRoutine, day: RoutineDay) => Promise<string>;
  startQuickLiveWorkout: (name?: string) => Promise<string>;
  commitLiveSet: (exerciseIndex: number, weightKg: number, reps: number, rir: number, setType: WorkoutSetType) => Promise<void>;
  addExtraLiveSet: (exerciseIndex: number, type?: WorkoutSetType) => void;
  applyLiveExerciseTarget: (
    exerciseIndex: number,
    weightKg: number | null,
    reps: number,
    suggestedSets?: number,
    perSetTargets?: PerSetProgressionTarget[]
  ) => void;
  finishLiveWorkout: (
    notes?: string,
    sessionRpe?: number,
    finalDurationSeconds?: number
  ) => Promise<{ success: boolean; error?: string; statusCode?: number }>;
  saveCompletedWorkoutOffline: (
    notes?: string,
    sessionRpe?: number,
    finalDurationSeconds?: number
  ) => { success: boolean; error?: string };
  abandonLiveWorkout: () => Promise<void>;
  resumeRecoveredLiveSession: () => void;
  discardRecoveredLiveSession: () => void;
  toggleLiveSessionPause: () => void;
  updateLiveSessionDuration: (seconds: number) => void;
  pendingOfflineSetsCount: number;
  pendingOfflineWorkoutsCount: number;
  syncPendingOfflineSets: () => Promise<void>;

  // Recipe Library & Weekly Plans (Increment 4)
  recipes: Recipe[];
  addRecipe: (recipe: Omit<Recipe, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  updateRecipe: (id: string, updates: Partial<Recipe>) => Promise<void>;
  deleteRecipe: (id: string) => Promise<void>;
  mealPlans: Record<string, WeeklyMealPlan>;
  currentMealPlan: WeeklyMealPlan;
  activeWeekStart: string;
  setActiveWeekStart: (weekStart: string) => void;
  assignRecipeToSlot: (date: string, moment: MealMoment, recipeId: string, servings?: number) => Promise<void>;
  addRecipeToMealSlot: (date: string, moment: MealMoment, recipeId: string, portions?: number) => Promise<void>;
  addFoodToMealSlot: (date: string, moment: MealMoment, food: FoodItem, grams: number) => Promise<void>;
  updateMealSlotItem: (
    date: string,
    moment: MealMoment,
    itemId: string,
    updates: { portions?: number; grams?: number }
  ) => Promise<void>;
  removeMealSlotItem: (date: string, moment: MealMoment, itemId: string) => Promise<void>;
  removeSlotFromPlan: (date: string, moment: MealMoment) => Promise<void>;
  logPlannedMeal: (date: string, moment: MealMoment, targetId?: string) => Promise<void>;
  logRecipeToday: (recipeId: string, servings?: number, moment?: MealMoment) => Promise<void>;
  logDayMenuToDailyLog: (date: string) => Promise<{ loggedCount: number; skippedCount: number }>;
  copyWeeklyPlanDayToDays: (sourceDate: string, targetDates: string[]) => Promise<number>;
  syncMealPlanToGroceries: (weekPlan?: WeeklyMealPlan) => Promise<SyncSummary>;

  // Modals for Recipes & Assigning
  isRecipeModalOpen: boolean;
  recipeModalData: { mode: 'create' | 'edit' | 'clone'; recipe?: Recipe; initialMoment?: MealMoment } | null;
  openRecipeModal: (options?: { mode?: 'create' | 'edit' | 'clone'; recipe?: Recipe; initialMoment?: MealMoment }) => void;
  closeRecipeModal: () => void;

  isAssignModalOpen: boolean;
  assignModalSlot: { date: string; moment: MealMoment; currentRecipeId?: string } | null;
  openAssignModal: (date: string, moment: MealMoment, currentRecipeId?: string) => void;
  closeAssignModal: () => void;

  // Hybrid Food Catalog (Global Verified PostgreSQL + Personal Athlete Foods)
  hybridFoods: FoodItem[];
  globalFoods: FoodItem[];
  personalFoods: FoodItem[];
  foodsCatalogLoading: boolean;
  refreshFoodsCatalog: () => Promise<FoodItem[]>;
  createPersonalFood: (input: HybridFoodInput) => Promise<FoodItem>;
  deletePersonalFood: (foodId: string) => Promise<void>;
  estimateFoodWithAi: (name: string) => Promise<AiEstimateFoodResult>;

  // Hybrid Exercise Catalog (Global PostgreSQL + Personal Athlete Exercises)
  hybridExercises: HybridExerciseRecord[];
  globalExercises: HybridExerciseRecord[];
  personalExercises: HybridExerciseRecord[];
  exercisesCatalogLoading: boolean;
  refreshExercisesCatalog: () => Promise<HybridExerciseRecord[]>;
  createPersonalExercise: (input: HybridExerciseInput) => Promise<HybridExerciseRecord>;
  deletePersonalExercise: (exerciseId: string) => Promise<void>;
}

const defaultUser: UserProfile = {
  id: 'usr_camilo_demo',
  name: 'Camilo R. (Demo)',
  email: 'camilo@vigor.co',
  avatarUrl: DEFAULT_AVATAR_URL,
  role: 'Atleta Pro',
  location: 'Bogotá (UTC-5)',
  joinedDate: 'Octubre 2024',
};

const DEMO_PERSONAL_FOODS_KEY = 'vigor_personal_foods_demo';
const DEMO_PERSONAL_EXERCISES_KEY = 'vigor_personal_exercises_demo';

function buildStaticFallbackGlobalFoods(): FoodItem[] {
  return NUTRITION_CATALOG.map(item => ({
    ...item,
    hybridCategory: item.hybridCategory ?? mapFoodCategoryToHybridCategory(item.category),
    origin: 'global',
    sourceLabel: item.sourceLabel ?? 'Base Verificada',
  }));
}

function buildStaticFallbackGlobalExercises(): HybridExerciseRecord[] {
  return EXERCISE_CATALOG.map(item => {
    const isHeavyCompound =
      item.movementPattern === 'sentadilla' ||
      item.movementPattern === 'bisagra_cadera' ||
      item.movementPattern === 'empuje_horizontal' ||
      item.movementPattern === 'traccion_horizontal';
    return {
      id: item.id,
      name: item.name,
      muscleSubgroup: item.muscleGroup,
      equipment: toEquipmentLabel(item.equipment),
      trackingMode:
        item.trackingMode || (item.equipment === 'peso_corporal' ? 'bodyweight_reps' : 'weight_reps'),
      defaultRestSeconds: item.defaultRestSeconds ?? (isHeavyCompound ? 120 : 90),
      technicalNotes: item.technicalNotes || item.instructions?.join(' ') || '',
      scope: 'global',
    };
  });
}

function loadDemoPersonalFoods(): FoodItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DEMO_PERSONAL_FOODS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FoodItem[]) : [];
  } catch {
    return [];
  }
}

function loadDemoPersonalExercises(): HybridExerciseRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DEMO_PERSONAL_EXERCISES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HybridExerciseRecord[]) : [];
  } catch {
    return [];
  }
}

const templateNotifications: AppNotification[] = [
  {
    id: 'notif-1',
    title: 'Cena programada pendiente',
    message: 'Salmón fresco con puré de batata (595 kcal) listo para registrar a las 20:30.',
    timestamp: 'Hace 15 min',
    category: 'nutricion',
    read: false,
    severity: 'info',
    actionPath: 'menu-semanal',
  },
  {
    id: 'notif-2',
    title: '¡Nuevo Récord Personal Validado!',
    message: 'Press de Banca Plano: 85.0 kg x 8 reps @ RIR 1 (+2.5 kg). 1RM pico estimado: 107.5 kg.',
    timestamp: 'Hoy, 09:12 AM',
    category: 'entrenamiento',
    read: false,
    severity: 'success',
    actionPath: 'progreso-del-entrenamiento',
  },
  {
    id: 'notif-3',
    title: 'Insumos pendientes en Lista de Compras',
    message: '12 artículos pendientes de adquisición para abastecer el Menú Semanal 43.',
    timestamp: 'Ayer, 18:30',
    category: 'compras',
    read: true,
    severity: 'warning',
    actionPath: 'lista-de-compras',
  },
];

const defaultBiometrics: BiometricConfig = (() => {
  const weightKg = 74.5;
  const heightCm = 178;
  const age = 30;
  const bodyFatPct = 15.2;
  const palFactor = 1.55;
  const targetDeltaKcal = -400;
  const proteinPerKg = 2.0;
  const fatPerKg = 0.8;

  const bmr = Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + 5);
  const tdee = Math.round(bmr * palFactor);
  const targetCalories = tdee + targetDeltaKcal;
  const targetProteinG = Math.round(weightKg * proteinPerKg);
  const targetFatG = Math.round(weightKg * fatPerKg);
  const targetCarbsG = Math.round((targetCalories - targetProteinG * 4 - targetFatG * 9) / 4);

  return {
    weightKg,
    heightCm,
    bodyFatPct,
    age,
    palFactor,
    targetDeltaKcal,
    proteinPerKg,
    fatPerKg,
    bmr,
    tdee,
    targetCalories,
    targetProteinG,
    targetFatG,
    targetCarbsG,
  };
})();

const templateGroceries: GroceryItem[] = [
  {
    id: 'meat-1',
    name: 'Pollo en filetes (Pechuga magra)',
    quantity: 1.75,
    unit: 'kg',
    department: 'carnes',
    status: 'completed',
    notes: 'Pechuga desgrasada en filetes homogéneos',
    recipeSource: 'Calculado de: 7 tomas de almuerzo (250g c/u)',
    nutritionInfo: 'Aporte: 402g Prot • 0g Carb • 21g Gras',
  },
  {
    id: 'meat-2',
    name: 'Salmón fresco salvaje',
    quantity: 400,
    unit: 'g',
    department: 'carnes',
    status: 'pending',
    notes: 'Lomos sin espinas, rico en Omega-3 EPA/DHA',
    recipeSource: 'Calculado de: 2 cenas programadas (Martes/Viernes)',
    nutritionInfo: 'Rico en Omega-3 EPA/DHA',
  },
  {
    id: 'dairy-1',
    name: 'Huevos campesinos (Grado AA)',
    quantity: 14,
    unit: 'unid',
    department: 'huevos',
    status: 'completed',
    notes: 'Huevos de pastoreo ricos en colina y luteína',
    recipeSource: 'Calculado de: Desayunos Lunes-Domingo (2 c/u)',
    nutritionInfo: 'Aporte: 84g Prot • 70g Gras',
  },
  {
    id: 'veg-1',
    name: 'Espinacas baby frescas',
    quantity: 300,
    unit: 'g',
    department: 'verduras',
    status: 'pending',
    notes: 'Listas para consumo en ensalada y batidos',
    recipeSource: 'Calculado de: Cenas Lunes, Miércoles, Sábado',
    nutritionInfo: 'Ricas en folato, hierro y nitratos',
  },
  {
    id: 'carb-1',
    name: 'Avena en copos integral',
    quantity: 1,
    unit: 'kg',
    department: 'carbohidratos',
    status: 'completed',
    notes: 'Copos gruesos no procesados sin azúcares añadidos',
    recipeSource: 'Calculado de: 7 desayunos (80g c/u)',
    nutritionInfo: 'Rica en betaglucanos y fibra soluble',
  },
  {
    id: 'fat-1',
    name: 'Aceite de Oliva Virgen Extra (AOVE)',
    quantity: 500,
    unit: 'ml',
    department: 'grasas',
    status: 'completed',
    notes: 'Acidez <0.4% prensado en frío',
    recipeSource: 'Calculado de: Aderezos diarios (20ml/día)',
    nutritionInfo: 'Ácido oleico y polifenoles antioxidantes',
  },
];

const templateMealLogs: MealLogItem[] = [
  {
    id: 'log-1',
    dateTime: '2024-10-24T08:15',
    moment: 'desayuno',
    title: 'Bowl de avena integral con frutos rojos y whey protein',
    description: 'Avena 80g, Frutos rojos 100g, Aislado de suero 30g, Semillas de chía 10g',
    portion: '320 g',
    calories: 520,
    protein: 38.5,
    carbs: 62.0,
    fats: 9.8,
    source: 'Plantilla',
    verified: true,
  },
  {
    id: 'log-2',
    dateTime: '2024-10-24T13:30',
    moment: 'almuerzo',
    title: 'Pechuga a la plancha con arroz jazmín y aguacate',
    description: 'Pechuga 220g, Arroz jazmín cocido 180g, Aguacate hass 50g, Brócoli al vapor',
    portion: '430 g',
    calories: 680,
    protein: 58.2,
    carbs: 64.0,
    fats: 16.5,
    source: 'Manual',
    verified: true,
  },
  {
    id: 'log-3',
    dateTime: '2024-10-24T17:00',
    moment: 'merienda',
    title: 'Yogur griego natural con nueces y miel',
    description: 'Yogur griego 0% 200g, Nueces de nogal 25g, Miel pura 10g',
    portion: '235 g',
    calories: 310,
    protein: 24.0,
    carbs: 22.0,
    fats: 14.0,
    source: 'Receta',
    verified: true,
  },
];

const initialWorkout: WorkoutExercise = {
  id: 'pendlay-1',
  name: 'Remo con Barra Pendlay (90°)',
  category: 'Espalda / Dorsal & Romboide',
  targetMuscles: 'Dorsal Ancho, Trapecio medio, Romboides, Erectores espinales',
  tempo: '2-0-1-0',
  cue: 'Torso estrictamente paralelo al suelo, inicio muerto en cada repetición desde tarima, tracción violenta al esternón bajo sin hiperextender cuello.',
  historicalRecord: '72.5 kg x 8, 8, 7, 7 reps (RIR 1)',
  sets: [
    { setNumber: 1, type: 'Aprox.', weightKg: 40.0, reps: 10, rir: 5, completed: true, estimated1RM: 53.3 },
    { setNumber: 2, type: 'Efectiva 1', weightKg: 75.0, reps: 8, rir: 2, completed: true, estimated1RM: 95.0 },
    { setNumber: 3, type: 'Efectiva 2', weightKg: 75.0, reps: 8, rir: 1, completed: true, estimated1RM: 95.0 },
    { setNumber: 4, type: 'Efectiva 3', weightKg: 75.0, reps: 7, rir: 1, completed: false, estimated1RM: 92.5 },
    { setNumber: 5, type: 'Efectiva 4', weightKg: 75.0, reps: 7, rir: 1, completed: false, estimated1RM: 92.5 },
  ],
};

const getRecentIsoDate = (daysAgo: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const initialCardioSessions: CardioSession[] = [
  {
    id: 'cardio-1',
    date: getRecentIsoDate(1),
    title: 'Fondo largo',
    details: 'Parque Simón Bolívar · terreno mixto, buena hidratación',
    notes: 'Parque Simón Bolívar · terreno mixto, buena hidratación',
    modality: 'running',
    sessionType: 'fondo_largo',
    distanceKm: 14.5,
    durationMinutes: 78.5,
    durationSeconds: 4710,
    paceSecPerKm: 325,
    rpe: 7,
  },
  {
    id: 'cardio-2',
    date: getRecentIsoDate(3),
    title: 'Rodaje suave',
    details: 'Carrera 7ma · ritmo cómodo de recuperación',
    notes: 'Carrera 7ma · ritmo cómodo de recuperación',
    modality: 'running',
    sessionType: 'rodaje_suave',
    distanceKm: 7.2,
    durationMinutes: 40.2,
    durationSeconds: 2412,
    paceSecPerKm: 335,
    rpe: 5,
  },
  {
    id: 'cardio-3',
    date: getRecentIsoDate(5),
    title: 'Intervalos HIIT',
    details: '10 rondas de 30s fuerte / 60s suave en pista',
    notes: '10 rondas de 30s fuerte / 60s suave en pista',
    modality: 'hiit',
    sessionType: 'hiit',
    durationMinutes: 15,
    durationSeconds: 900,
    rounds: 10,
    rpe: 8,
  },
];

const initialNotificationPreferences: NotificationPreferences = {
  mealReminders: true,
  workoutAlerts: true,
  groceryAlerts: true,
  systemSync: true,
  soundEnabled: true,
  pushEnabled: false,
  pushPermission: typeof window !== 'undefined' && 'Notification' in window ? (Notification.permission as any) : 'default',
};

const defaultMealPartition: MealMomentPartition = {
  desayunoPct: 25,
  almuerzoPct: 35,
  meriendaPct: 15,
  cenaPct: 25,
};

const loadScopedPreference = <T,>(baseKey: string, scopeKey: string, fallback: T): T => {
  try {
    const scopedVal = localStorage.getItem(scopeKey);
    if (scopedVal) return JSON.parse(scopedVal);
    const legacyVal = localStorage.getItem(baseKey);
    if (legacyVal) return JSON.parse(legacyVal);
  } catch {}
  return fallback;
};

function isNetworkOrUnavailableError(err: unknown): boolean {
  if (err instanceof CleanSlateRepositoryError) {
    return (
      err.statusCode === 0 ||
      err.statusCode === 401 ||
      err.statusCode === 502 ||
      err.statusCode === 503 ||
      err.code === 'UNAUTHENTICATED' ||
      err.code === 'SESSION_EXPIRED' ||
      err.code === 'NETWORK_ERROR'
    );
  }
  return false;
}

function isServerAuthRejection(err: unknown): boolean {
  return (
    err instanceof CleanSlateRepositoryError &&
    err.origin === 'http_server' &&
    (err.httpStatusReceived === 401 || err.httpStatusReceived === 403)
  );
}

function isIdempotentAlreadyGoneError(err: unknown, op: OfflineSyncOperation): boolean {
  if (op.method !== 'DELETE') return false;
  return (
    err instanceof CleanSlateRepositoryError &&
    (err.httpStatusReceived === 404 || err.statusCode === 404 || err.code === 'HTTP_NOT_FOUND')
  );
}

function isOfflineOrNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof CleanSlateRepositoryError) {
    if (isServerAuthRejection(err)) {
      return false;
    }
    if (
      err.origin === 'client_synthetic' &&
      (err.code === 'NETWORK_ERROR' || err.code === 'REQUEST_TIMEOUT' || err.code === 'CSRF_TOKEN_MISSING')
    ) {
      return true;
    }
    if (err.statusCode === 0 || err.statusCode === 502 || err.statusCode === 503 || err.statusCode === 504) {
      return true;
    }
  }
  return false;
}

function resolveEffectiveAuthRoute(): ParsedAppRoute {
  if (typeof window === 'undefined') {
    return parseAppRoute({ pathname: '/', search: '', origin: 'http://localhost' });
  }
  const directRoute = parseAppRoute(window.location);
  if (
    directRoute.routeId === 'auth-login' ||
    directRoute.routeId === 'auth-callback' ||
    directRoute.routeId === 'accept-invitation' ||
    directRoute.routeId === 'legal'
  ) {
    return directRoute;
  }

  const rawHash = (window.location.hash || '').replace(/^#/, '');
  if (rawHash) {
    const normalizedHash = rawHash.startsWith('/') ? rawHash : `/${rawHash}`;
    const qIndex = normalizedHash.indexOf('?');
    const hashPathname = qIndex >= 0 ? normalizedHash.slice(0, qIndex) : normalizedHash;
    const hashSearch = qIndex >= 0 ? normalizedHash.slice(qIndex) : '';
    const hashRoute = parseAppRoute({
      pathname: hashPathname,
      search: hashSearch,
      origin: window.location.origin,
    });
    // Never classify `#/login` hash as `/auth/login` pathname redirect; `#/login` is already canonical.
    if (
      hashRoute.routeId === 'auth-callback' ||
      hashRoute.routeId === 'accept-invitation'
    ) {
      return hashRoute;
    }
  }

  return directRoute;
}

const LEGACY_NAVIGATION_REDIRECTS: Record<string, NavigationPath> = {
  'planificador-mesociclo': 'rutina-de-entrenamiento',
  planificador: 'rutina-de-entrenamiento',
  'configuracion-nutricional': 'guia-y-ajustes',
  'registro-de-comidas': 'registro-diario',
  'registro-comidas': 'registro-diario',
  sustituciones: 'registro-diario',
  equivalencias: 'registro-diario',
  'aviso-legal': 'legal',
};

function resolveLegalPathFromPathname(rawPathname: string): Extract<NavigationPath, 'legal' | 'privacidad' | 'terminos' | 'cookies'> {
  const clean = (rawPathname || '').split('?')[0].replace(/^#?\/+/, '').toLowerCase().trim();
  if (clean === 'privacidad') return 'privacidad';
  if (clean === 'terminos') return 'terminos';
  if (clean === 'cookies') return 'cookies';
  return 'legal';
}

function normalizeNavigationCandidate(rawPath: string): string {
  const clean = (rawPath || '').split('?')[0].replace(/^#?\/+/, '').trim();
  return LEGACY_NAVIGATION_REDIRECTS[clean] ?? clean;
}

function resolveTargetPathFromSafeNext(safeNextPath: string): NavigationPath {
  const cleanCandidate = normalizeNavigationCandidate(safeNextPath);
  if (cleanCandidate && isPrivatePath(cleanCandidate)) {
    return cleanCandidate;
  }
  return 'dashboard-nutricional';
}

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const getInitialPath = (): NavigationPath => {
    if (typeof window !== 'undefined') {
      const parsed = resolveEffectiveAuthRoute();
      if (parsed.routeId === 'accept-invitation') return 'aceptar-invitacion';
      if (parsed.routeId === 'auth-login') return 'login';
      if (parsed.routeId === 'legal') return resolveLegalPathFromPathname(parsed.pathname);
      if (parsed.routeId === 'auth-callback') {
        return resolveTargetPathFromSafeNext(parsed.safeNextPath);
      }
      if (window.location.hash) {
        const rawHash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
        if (!rawHash) return 'landing';
        const normalizedHash = normalizeNavigationCandidate(rawHash);
        if (isPrivatePath(normalizedHash) || PUBLIC_NAVIGATION_PATHS.includes(normalizedHash as any)) {
          return normalizedHash as NavigationPath;
        }
      }
      const cleanPathname = normalizeNavigationCandidate(window.location.pathname);
      if (cleanPathname && isPrivatePath(cleanPathname)) {
        return cleanPathname;
      }
    }
    return 'landing';
  };

  const [currentPath, setCurrentPath] = useState<NavigationPath>(getInitialPath);
  const currentPathRef = useRef<NavigationPath>(currentPath);
  currentPathRef.current = currentPath;
  const isSyncingRouteRef = useRef<boolean>(false);
  const [redirectPath, setRedirectPath] = useState<NavigationPath | null>(null);
  const callbackAttemptedRef = useRef<string | null>(null);

  // Server HTTP HMAC Session State
  const [sessionUid, setSessionUid] = useState<string | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => {
    return localStorage.getItem('vigor_is_demo') === 'true';
  });
  const [authStatus, setAuthStatus] = useState<AuthStatus>('initializing');
  const [authError, setAuthError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const isOfflineHydratedRef = useRef<boolean>(false);
  const [pendingOfflineSetsCount, setPendingOfflineSetsCount] = useState<number>(0);
  const [pendingOfflineWorkoutsCount, setPendingOfflineWorkoutsCount] = useState<number>(0);
  const [pendingQueueOpsCount, setPendingQueueOpsCount] = useState<number>(0);

  useEffect(() => {
    migrateLegacyPendingSets();
  }, []);

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      const saved = localStorage.getItem('vigor_demo_user');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {}
      }
    }
    return null;
  });

  const [currentUserRole, setCurrentUserRole] = useState<UserRole>('athlete');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  // Notifications State
  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return [];
    const saved = localStorage.getItem('vigor_notifications');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {}
    }
    return templateNotifications;
  });

  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    const savedUser = localStorage.getItem('vigor_auth_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = isDemo ? parsed.id : `uid_${parsed.id}`;
      } catch {}
    }
    return loadScopedPreference('vigor_notif_prefs', `vigor_notif_prefs_${uid}`, initialNotificationPreferences);
  });
  const [isNotificationPanelOpen, setIsNotificationPanelOpen] = useState(false);
  const [isPreferencesModalOpen, setIsPreferencesModalOpen] = useState(false);

  // Biometrics & Nutrition
  const [biometrics, setBiometrics] = useState<BiometricConfig>(defaultBiometrics);
  const [biometricLogs, setBiometricLogs] = useState<BiometricLogEntry[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return [];
    const savedUser = localStorage.getItem('vigor_auth_user') || localStorage.getItem('vigor_demo_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = parsed.id;
      } catch {}
    }
    try {
      const saved = localStorage.getItem(`vigor_biometric_logs_${uid}`);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [
      { id: 'bio_seed_4', date: '2024-10-24', recordedAt: '2024-10-24T08:00:00.000Z', weightKg: 74.5, bodyFatPct: 15.2, heightCm: 178, notes: 'Control matutino en ayunas' },
      { id: 'bio_seed_3', date: '2024-10-17', recordedAt: '2024-10-17T08:00:00.000Z', weightKg: 74.9, bodyFatPct: 15.5, heightCm: 178 },
      { id: 'bio_seed_2', date: '2024-10-10', recordedAt: '2024-10-10T08:00:00.000Z', weightKg: 75.4, bodyFatPct: 15.8, heightCm: 178 },
      { id: 'bio_seed_1', date: '2024-10-03', recordedAt: '2024-10-03T08:00:00.000Z', weightKg: 76.0, bodyFatPct: 16.1, heightCm: 178 },
    ];
  });
  const [mealPartition, setMealPartition] = useState<MealMomentPartition>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    const savedUser = localStorage.getItem('vigor_auth_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = isDemo ? parsed.id : `uid_${parsed.id}`;
      } catch {}
    }
    return loadScopedPreference('vigor_meal_partition', `vigor_meal_partition_${uid}`, defaultMealPartition);
  });

  const [athletePreferences, setAthletePreferences] = useState<AthletePreferences>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    const savedUser = localStorage.getItem('vigor_auth_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = isDemo ? parsed.id : `uid_${parsed.id}`;
      } catch {}
    }
    return loadScopedPreference('vigor_athlete_prefs', `vigor_athlete_prefs_${uid}`, DEFAULT_ATHLETE_PREFERENCES);
  });

  // Groceries & Meals
  const [groceries, setGroceries] = useState<GroceryItem[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return [];
    const saved = localStorage.getItem('vigor_groceries');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {}
    }
    return templateGroceries;
  });

  const [mealLogs, setMealLogs] = useState<MealLogItem[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return [];
    const savedUser = localStorage.getItem('vigor_auth_user');
    let uid = 'demo-user-athlete';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = parsed.id;
      } catch {}
    }
    const scopedKey = `vigor_meal_logs_${uid}`;
    const saved = localStorage.getItem(scopedKey) || localStorage.getItem('vigor_meal_logs');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {}
    }
    return templateMealLogs;
  });

  const [dailyLogsByDate, setDailyLogsByDate] = useState<Record<string, DailyLogEntry>>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return {};
    const savedUser = localStorage.getItem('vigor_auth_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = parsed.id;
      } catch {}
    }
    try {
      const saved = localStorage.getItem(`vigor_daily_logs_${uid}`);
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      '2024-10-24': { date: '2024-10-24', waterLiters: 2.0, fastingDeclared: false, notes: '' },
    };
  });

  // Workout
  const [activeWorkout, setActiveWorkout] = useState<WorkoutExercise>(initialWorkout);
  const [workoutHistory, setWorkoutHistory] = useState<WorkoutSessionRecord[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      try {
        const savedUser = localStorage.getItem('vigor_auth_user');
        let uid = 'demo_camilo';
        if (savedUser) {
          try {
            const parsed = JSON.parse(savedUser);
            if (parsed?.id) uid = parsed.id;
          } catch {}
        }
        const saved = localStorage.getItem(`vigor_workout_sessions_${uid}`) || localStorage.getItem('vigor_workout_sessions_demo');
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    return [];
  });
  const initialRestStateRef = useRef<PersistedRestTimerState | null>(null);
  if (initialRestStateRef.current === null) {
    initialRestStateRef.current = loadPersistedRestTimerState();
  }
  const restTimerMetaRef = useRef<PersistedRestTimerState>(initialRestStateRef.current);

  const [restTimerSeconds, setRestTimerSeconds] = useState<number>(() =>
    computeRestRemainingSeconds(restTimerMetaRef.current)
  );
  const [restTargetSeconds, setRestTargetSeconds] = useState<number>(
    () => restTimerMetaRef.current.restDurationSeconds || 90
  );
  const [isRestTimerRunning, setIsRestTimerRunning] = useState<boolean>(
    () => restTimerMetaRef.current.isRestTimerRunning
  );
  const [isRestCompletedAlert, setIsRestCompletedAlert] = useState<boolean>(false);
  const [cardioSessions, setCardioSessions] = useState<CardioSession[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) return [];
    const savedUser = localStorage.getItem('vigor_auth_user') || localStorage.getItem('vigor_demo_user');
    let uid = 'demo_camilo';
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.id) uid = parsed.id;
      } catch {}
    }
    try {
      const saved = localStorage.getItem(`vigor_cardio_sessions_${uid}`);
      if (saved) return JSON.parse(saved);
    } catch {}
    return initialCardioSessions;
  });

  // Live Workout Execution Engine
  const [activeLiveWorkout, setActiveLiveWorkout] = useState<ExecutedWorkout | null>(() => {
    try {
      const saved = localStorage.getItem(LIVE_SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.id && parsed.status === 'in_progress') {
          const normalized = normalizeLiveWorkoutTiming(parsed as ExecutedWorkout);
          localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(normalized));
          return normalized;
        }
      }
    } catch {}
    return null;
  });

  const isLiveSessionPaused = Boolean(activeLiveWorkout?.pausedAt != null);

  const [hasRecoveredLiveSession, setHasRecoveredLiveSession] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(LIVE_SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return !!(parsed?.id && parsed.status === 'in_progress');
      }
    } catch {}
    return false;
  });

  const [executedWorkoutsHistory, setExecutedWorkoutsHistory] = useState<ExecutedWorkout[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      try {
        const savedUser = localStorage.getItem('vigor_auth_user');
        let uid = 'demo_camilo';
        if (savedUser) {
          try {
            const parsed = JSON.parse(savedUser);
            if (parsed?.id) uid = parsed.id;
          } catch {}
        }
        const saved = localStorage.getItem(`vigor_executed_workouts_${uid}`) || localStorage.getItem('vigor_executed_workouts_demo');
        if (saved) return JSON.parse(saved);
        const demoSeed = createDemoExecutedWorkoutsHistory(uid);
        localStorage.setItem(`vigor_executed_workouts_${uid}`, JSON.stringify(demoSeed));
        return demoSeed;
      } catch {}
    }
    return [];
  });

  // Workout Routines
  const [workoutRoutines, setWorkoutRoutines] = useState<WorkoutRoutine[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      const savedUser = localStorage.getItem('vigor_auth_user');
      let uid = 'demo_camilo';
      if (savedUser) {
        try {
          const parsed = JSON.parse(savedUser);
          if (parsed?.id) uid = parsed.id;
        } catch {}
      }
      const demoKey = `vigor_workout_routines_${uid}`;
      const saved = localStorage.getItem(demoKey) ?? localStorage.getItem('vigor_workout_routines_demo');
      if (saved !== null) {
        try {
          return JSON.parse(saved);
        } catch {}
      }
      const defaultDemo = instantiateRoutineFromTemplate('template_torso_pierna_4d', uid);
      return [defaultDemo];
    }
    return [];
  });

  const [activeRoutineIdState, setActiveRoutineIdState] = useState<string | null>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      const savedUser = localStorage.getItem('vigor_auth_user');
      let uid = 'demo_camilo';
      if (savedUser) {
        try {
          const parsed = JSON.parse(savedUser);
          if (parsed?.id) uid = parsed.id;
        } catch {}
      }
      const savedActive = localStorage.getItem(`vigor_active_routine_${uid}`);
      return savedActive || null;
    }
    return null;
  });

  const [routineSyncStatus, setRoutineSyncStatus] = useState<'synced' | 'saving' | 'error' | 'idle'>('idle');

  const activeRoutine = useMemo<WorkoutRoutine | null>(() => {
    if (workoutRoutines.length === 0) return null;
    if (activeRoutineIdState) {
      const found = workoutRoutines.find(r => r.id === activeRoutineIdState);
      if (found) return found;
    }
    const def = workoutRoutines.find(r => r.isActive || r.isDefault);
    return def || workoutRoutines[0];
  }, [workoutRoutines, activeRoutineIdState]);

  const [mesocycles, setMesocycles] = useState<Mesocycle[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (isDemo) {
      const savedUser = localStorage.getItem('vigor_auth_user') || localStorage.getItem('vigor_demo_user');
      let uid = 'demo_camilo';
      if (savedUser) {
        try {
          const parsed = JSON.parse(savedUser);
          if (parsed?.id) uid = parsed.id;
        } catch {}
      }
      const saved = localStorage.getItem(`vigor_mesocycles_${uid}`);
      if (saved) {
        try {
          const parsed = JSON.parse(saved) as Mesocycle[];
          if (Array.isArray(parsed)) return parsed;
        } catch {}
      }
    }
    return [];
  });

  const activeMesocycle = useMemo<Mesocycle | null>(() => {
    return mesocycles.find(m => m.status === 'active') || null;
  }, [mesocycles]);

  const [sessionDeloadFlag, setSessionDeloadFlag] = useState<boolean>(false);

  useEffect(() => {
    const scopeUid = sessionUid || currentUser?.id || (isDemoMode ? 'demo_camilo' : '');
    if (!scopeUid) {
      setSessionDeloadFlag(false);
      return;
    }
    try {
      setSessionDeloadFlag(localStorage.getItem(`vigor_deload_flag_${scopeUid}`) === 'true');
    } catch {
      setSessionDeloadFlag(false);
    }
  }, [sessionUid, currentUser?.id, isDemoMode]);

  const isDeloadWeekActive = useMemo<boolean>(() => {
    if (activeMesocycle) {
      return Boolean(activeMesocycle.isDeloadWeek);
    }
    return sessionDeloadFlag;
  }, [activeMesocycle, sessionDeloadFlag]);

  const activateWorkoutRoutine = async (id: string): Promise<void> => {
    if (!id) return;
    setActiveRoutineIdState(id);
    const updatedLocal = workoutRoutines.map(r => ({
      ...r,
      isActive: r.id === id,
      isDefault: r.id === id,
    }));
    setWorkoutRoutines(updatedLocal);

    const uid = sessionUid || currentUser?.id;
    if (isDemoMode || !sessionUid) {
      if (uid) {
        localStorage.setItem(`vigor_workout_routines_${uid}`, JSON.stringify(updatedLocal));
        localStorage.setItem(`vigor_active_routine_${uid}`, id);
      }
      setRoutineSyncStatus('synced');
      return;
    }

    setRoutineSyncStatus('saving');
    try {
      const res = await athleteRepo.activateWorkoutRoutine(sessionUid, id);
      if (Array.isArray(res.routines) && res.routines.length > 0) {
        setWorkoutRoutines(res.routines.map(r => fromCleanWorkoutRoutine(r, sessionUid)));
      }
      setRoutineSyncStatus('synced');
    } catch (err) {
      setRoutineSyncStatus('error');
      throw err;
    }
  };

  const setActiveRoutineId = (id: string) => {
    activateWorkoutRoutine(id).catch(err =>
      console.warn('Aviso al establecer rutina activa:', err)
    );
  };

  // Date Selection for Nutrition & Diary
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    return isDemo ? '2024-10-24' : getTodayLocalDateString();
  });
  const [hasBiometricsConfigured, setHasBiometricsConfigured] = useState<boolean>(() => {
    return localStorage.getItem('vigor_is_demo') === 'true';
  });
  const [mealDrawerMoment, setMealDrawerMoment] = useState<MealMoment | undefined>(undefined);

  // Recipe Library & Weekly Meal Plans
  const [recipes, setRecipes] = useState<Recipe[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) {
      return [];
    }
    const saved = localStorage.getItem('vigor_recipes_demo');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Recipe[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const templateIds = new Set(TEMPLATE_RECIPES.map(t => t.id));
          const savedMap = new Map(parsed.map(r => [r.id, r]));
          const mergedTemplates = TEMPLATE_RECIPES.map(tpl => {
            const savedTpl = savedMap.get(tpl.id);
            return savedTpl
              ? { ...savedTpl, isBaseTemplate: true, isCustom: false }
              : { ...tpl, isBaseTemplate: true, isCustom: false };
          });
          const customSaved = parsed
            .filter(r => !templateIds.has(r.id))
            .map(r => ({ ...r, isCustom: true, isBaseTemplate: false }));
          return [...customSaved, ...mergedTemplates];
        }
      } catch {}
    }
    return TEMPLATE_RECIPES;
  });

  const [activeWeekStart, setActiveWeekStart] = useState<string>(() => {
    const { weekStart } = getWeekStartEnd(getTodayLocalDateString());
    return weekStart;
  });

  const [mealPlans, setMealPlans] = useState<Record<string, WeeklyMealPlan>>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    if (!isDemo) {
      return {};
    }
    const saved = localStorage.getItem('vigor_meal_plans_demo');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Record<string, WeeklyMealPlan>;
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          const normalized: Record<string, WeeklyMealPlan> = {};
          for (const [k, plan] of Object.entries(parsed)) {
            if (plan && typeof plan === 'object') {
              normalized[k] = normalizeWeeklyMealPlan(plan, TEMPLATE_RECIPES);
            }
          }
          return normalized;
        }
      } catch {}
    }
    const { weekStart, weekEnd } = getWeekStartEnd(getTodayLocalDateString());
    const defaultPlan = createDefaultWeeklyPlan(weekStart, weekEnd, 'usr_camilo_demo', TEMPLATE_RECIPES);
    return {
      [weekStart]: defaultPlan,
      [defaultPlan.id]: defaultPlan,
    };
  });

  // Hybrid Food Catalog State
  const [globalFoods, setGlobalFoods] = useState<FoodItem[]>(() => buildStaticFallbackGlobalFoods());
  const [personalFoods, setPersonalFoods] = useState<FoodItem[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    return isDemo ? loadDemoPersonalFoods() : [];
  });
  const [foodsCatalogLoading, setFoodsCatalogLoading] = useState(false);

  const hybridFoods = useMemo(
    () => [...personalFoods, ...globalFoods],
    [personalFoods, globalFoods]
  );

  // Hybrid Exercise Catalog State
  const [globalExercises, setGlobalExercises] = useState<HybridExerciseRecord[]>(() =>
    buildStaticFallbackGlobalExercises()
  );
  const [personalExercises, setPersonalExercises] = useState<HybridExerciseRecord[]>(() => {
    const isDemo = localStorage.getItem('vigor_is_demo') === 'true';
    return isDemo ? loadDemoPersonalExercises() : [];
  });
  const [exercisesCatalogLoading, setExercisesCatalogLoading] = useState(false);

  const hybridExercises = useMemo(
    () => [...personalExercises, ...globalExercises],
    [personalExercises, globalExercises]
  );

  // Modals
  const [isRecipeModalOpen, setIsRecipeModalOpen] = useState(false);
  const [recipeModalData, setRecipeModalData] = useState<{
    mode: 'create' | 'edit' | 'clone';
    recipe?: Recipe;
    initialMoment?: MealMoment;
  } | null>(null);

  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [assignModalSlot, setAssignModalSlot] = useState<{
    date: string;
    moment: MealMoment;
    currentRecipeId?: string;
  } | null>(null);

  const [isMealDrawerOpen, setIsMealDrawerOpen] = useState(false);
  const [isWorkoutModalOpen, setIsWorkoutModalOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'info' | 'warning' = 'success') => {
    const id = Date.now().toString();
    setToast({ id, text, type });
    setTimeout(() => {
      setToast(current => (current?.id === id ? null : current));
    }, 3000);
  }, []);

  const refreshPendingQueueCount = useCallback(
    async (uidOverride?: string | null): Promise<number> => {
      const targetUid = uidOverride ?? sessionUid;
      if (!targetUid || isDemoMode) {
        setPendingQueueOpsCount(0);
        return 0;
      }
      const count = await getUserQueueCount(targetUid);
      setPendingQueueOpsCount(count);
      return count;
    },
    [isDemoMode, sessionUid]
  );

  const enqueueMutationOffline = useCallback(
    async <TPayload,>(
      uid: string,
      input: {
        entityType: OfflineSyncOperation['entityType'];
        entityId: string;
        method: OfflineSyncOperation['method'];
        payload: TPayload;
        createdLocally?: boolean;
      }
    ): Promise<void> => {
      const updated = await offlineSyncQueue.enqueue(uid, input);
      setPendingQueueOpsCount(updated.length);
    },
    []
  );

  const setPathIfChanged = useCallback((targetPath: NavigationPath) => {
    setCurrentPath(prev => (prev === targetPath ? prev : targetPath));
  }, []);

  const setHashIfChanged = useCallback((targetPath: NavigationPath) => {
    if (typeof window === 'undefined') return;
    const desiredHash = targetPath === 'landing' ? '#/' : `#/${targetPath}`;
    if (window.location.hash !== desiredHash) {
      window.location.hash = desiredHash;
    }
  }, []);

  const syncToRootWithHash = useCallback(
    (targetPath: NavigationPath) => {
      if (typeof window === 'undefined') return;
      const desiredHash = targetPath === 'landing' ? '#/' : `#/${targetPath}`;
      if (window.location.pathname !== '/' || window.location.search !== '') {
        window.history.replaceState({}, '', `/${desiredHash}`);
      } else if (window.location.hash !== desiredHash) {
        window.location.hash = desiredHash;
      }
    },
    []
  );

  const navigate = useCallback(
    (path: NavigationPath) => {
      if (isPrivatePath(path) && authStatus !== 'authenticated') {
        setRedirectPath(prev => (prev === path ? prev : path));
        if (currentPathRef.current !== 'login') {
          setPathIfChanged('login');
        }
        setHashIfChanged('login');
        setIsMobileSidebarOpen(false);
        return;
      }

      if (
        authStatus === 'authenticated' &&
        currentUser?.onboardingCompleted === false &&
        path !== 'onboarding' &&
        !isLegalPath(path)
      ) {
        if (currentPathRef.current !== 'onboarding') {
          setPathIfChanged('onboarding');
          showToast('Por favor completa la configuración inicial para ingresar a tu dashboard personalizado.', 'info');
        }
        setHashIfChanged('onboarding');
        setIsMobileSidebarOpen(false);
        return;
      }

      const desiredHash = path === 'landing' ? '#/' : `#/${path}`;
      if (
        currentPathRef.current === path &&
        (typeof window === 'undefined' || window.location.hash === desiredHash)
      ) {
        setIsMobileSidebarOpen(false);
        return;
      }

      setPathIfChanged(path);
      setHashIfChanged(path);
      setIsMobileSidebarOpen(false);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [authStatus, currentUser?.onboardingCompleted, setHashIfChanged, setPathIfChanged, showToast]
  );

  useEffect(() => {
    const handleHashChange = () => {
      if (isSyncingRouteRef.current) return;
      isSyncingRouteRef.current = true;
      try {
        const effectiveAuthRoute = resolveEffectiveAuthRoute();
        if (effectiveAuthRoute.routeId === 'accept-invitation') {
          setPathIfChanged('aceptar-invitacion');
          return;
        }
        if (effectiveAuthRoute.routeId === 'auth-login') {
          if (authStatus === 'authenticated') {
            const target: NavigationPath =
              currentUser?.onboardingCompleted === false ? 'onboarding' : 'dashboard-nutricional';
            syncToRootWithHash(target);
            setPathIfChanged(target);
          } else {
            syncToRootWithHash('login');
            setPathIfChanged('login');
          }
          return;
        }

        if (effectiveAuthRoute.routeId === 'auth-callback') {
          setPathIfChanged(resolveTargetPathFromSafeNext(effectiveAuthRoute.safeNextPath));
          return;
        }

        const rawHash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
        if (!rawHash) {
          if (effectiveAuthRoute.routeId === 'legal') {
            setPathIfChanged(resolveLegalPathFromPathname(effectiveAuthRoute.pathname));
            return;
          }
          setPathIfChanged('landing');
          return;
        }
        const normalizedHash = normalizeNavigationCandidate(rawHash);
        const hash = normalizedHash as NavigationPath;

        if (isPrivatePath(hash)) {
          if (authStatus === 'unauthenticated') {
            setRedirectPath(prev => (prev === hash ? prev : hash));
            setPathIfChanged('login');
            setHashIfChanged('login');
            return;
          }
          if (currentUser?.onboardingCompleted === false && hash !== 'onboarding') {
            setPathIfChanged('onboarding');
            setHashIfChanged('onboarding');
            return;
          }
          if (normalizedHash !== rawHash) {
            setHashIfChanged(hash);
          }
        }

        if (isPrivatePath(hash) || PUBLIC_NAVIGATION_PATHS.includes(hash as any)) {
          setPathIfChanged(hash);
        }
      } finally {
        isSyncingRouteRef.current = false;
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [authStatus, currentUser?.onboardingCompleted, setHashIfChanged, setPathIfChanged, syncToRootWithHash]);

  useEffect(() => {
    if (authStatus === 'initializing') {
      return;
    }

    if (authStatus === 'unauthenticated') {
      if (
        currentPath === 'login' ||
        currentPath === 'landing' ||
        currentPath === 'aceptar-invitacion' ||
        isLegalPath(currentPath)
      ) {
        return;
      }
      if (isPrivatePath(currentPath)) {
        setRedirectPath(prev => (prev === currentPath ? prev : currentPath));
        setPathIfChanged('login');
        setHashIfChanged('login');
      }
    } else if (authStatus === 'authenticated') {
      if (isLegalPath(currentPath)) {
        return;
      }
      if (currentUser?.onboardingCompleted === false) {
        if (currentPath !== 'onboarding') {
          setPathIfChanged('onboarding');
          setHashIfChanged('onboarding');
        }
      } else if (
        currentPath === 'login' ||
        currentPath === 'registro' ||
        currentPath === 'recuperar-password' ||
        currentPath === 'onboarding'
      ) {
        const target =
          redirectPath && isPrivatePath(redirectPath) && redirectPath !== 'onboarding'
            ? redirectPath
            : 'dashboard-nutricional';
        if (currentPath === target) {
          return;
        }
        setRedirectPath(null);
        setPathIfChanged(target);
        setHashIfChanged(target);
      }
    }
  }, [
    authStatus,
    currentUser?.onboardingCompleted,
    currentPath,
    redirectPath,
    setHashIfChanged,
    setPathIfChanged,
  ]);

  const hydrateRemoteWorkspace = useCallback(async (uid: string, actorFallback?: Record<string, unknown>) => {
    const snap = await athleteRepo.hydrateWorkspace(uid);
    const mappedProfile = fromCleanProfile(snap.profile);
    const role = resolveUserRole(snap.profile as unknown as Record<string, unknown>) || resolveUserRole(actorFallback);

    setSessionUid(uid);
    setIsDemoMode(false);
    localStorage.setItem('vigor_is_demo', 'false');
    localStorage.removeItem('vigor_demo_user');

    setCurrentUser(mappedProfile);
    setCurrentUserRole(role);
    setUnverifiedEmail(null);

    const mappedBiometrics = snap.biometrics ? fromCleanBiometrics(snap.biometrics) : defaultBiometrics;
    const mappedHasBiometrics = Boolean(snap.biometrics);
    if (snap.biometrics) {
      setBiometrics(mappedBiometrics);
      setHasBiometricsConfigured(true);
    } else {
      setBiometrics(defaultBiometrics);
      setHasBiometricsConfigured(false);
    }

    const mappedBiometricLogs = (snap.biometricLogs || [])
      .map(fromCleanBiometricLog)
      .sort((a, b) => (b.date !== a.date ? b.date.localeCompare(a.date) : b.recordedAt.localeCompare(a.recordedAt)));
    setBiometricLogs(mappedBiometricLogs);

    const fallbackNotif = loadScopedPreference(
      'vigor_notif_prefs',
      `vigor_notif_prefs_uid_${uid}`,
      initialNotificationPreferences
    );
    const fallbackPart = loadScopedPreference(
      'vigor_meal_partition',
      `vigor_meal_partition_uid_${uid}`,
      defaultMealPartition
    );
    const fallbackAthlete = loadScopedPreference(
      'vigor_athlete_prefs',
      `vigor_athlete_prefs_uid_${uid}`,
      {
        ...DEFAULT_ATHLETE_PREFERENCES,
        onboardingCompleted: mappedProfile.onboardingCompleted ?? true,
        onboardingStep: mappedProfile.onboardingStep ?? 1,
        timezone: mappedProfile.location || 'America/Bogota',
      }
    );

    let resolvedAthletePrefs = fallbackAthlete;
    let resolvedNotifPrefs = fallbackNotif;
    let resolvedMealPart = fallbackPart;
    if (snap.preferences) {
      const mappedPrefs = fromCleanPreferences(
        snap.preferences,
        fallbackAthlete,
        fallbackNotif,
        fallbackPart
      );
      resolvedAthletePrefs = mappedPrefs.athletePreferences;
      resolvedNotifPrefs = mappedPrefs.notificationPreferences;
      resolvedMealPart = mappedPrefs.mealPartition;
      setAthletePreferences(mappedPrefs.athletePreferences);
      setNotificationPreferences(mappedPrefs.notificationPreferences);
      setMealPartition(mappedPrefs.mealPartition);
      localStorage.setItem(`vigor_athlete_prefs_uid_${uid}`, JSON.stringify(mappedPrefs.athletePreferences));
      localStorage.setItem(`vigor_notif_prefs_uid_${uid}`, JSON.stringify(mappedPrefs.notificationPreferences));
      localStorage.setItem(`vigor_meal_partition_uid_${uid}`, JSON.stringify(mappedPrefs.mealPartition));
    } else {
      setAthletePreferences(fallbackAthlete);
      setNotificationPreferences(fallbackNotif);
      setMealPartition(fallbackPart);
    }

    const mappedGroceries = snap.groceries.map(fromCleanGrocery);
    setGroceries(mappedGroceries);
    const mappedMealLogs = snap.mealLogs.map(fromCleanMealLog);
    setMealLogs(mappedMealLogs);

    const mappedDailyLogs: Record<string, DailyLogEntry> = {};
    for (const dl of snap.dailyLogs || []) {
      const entry = fromCleanDailyLog(dl);
      mappedDailyLogs[entry.date] = entry;
    }
    setDailyLogsByDate(mappedDailyLogs);
    setSelectedDate(prev => (prev === '2024-10-24' ? getTodayLocalDateString() : prev));
    const currentWeekStart = getWeekStartEnd(getTodayLocalDateString()).weekStart;
    setActiveWeekStart(prev => (prev === '2024-10-21' ? currentWeekStart : prev));

    const mappedRecipes = (snap.recipes || []).map(r => ({
      ...fromCleanRecipe(r, uid),
      isCustom: true,
      isBaseTemplate: false,
    }));
    setRecipes(mappedRecipes);

    const mappedPlans: Record<string, WeeklyMealPlan> = {};
    for (const p of snap.mealPlans) {
      const plan = fromCleanMealPlan(p, uid, mappedRecipes);
      mappedPlans[plan.weekStart] = plan;
      mappedPlans[plan.id] = plan;
    }
    setMealPlans(mappedPlans);

    const mappedRoutines = snap.workoutRoutines.map(r => fromCleanWorkoutRoutine(r, uid));
    setWorkoutRoutines(mappedRoutines);
    const defRoutine = mappedRoutines.find(r => r.isActive || r.isDefault) || mappedRoutines[0] || null;
    const resolvedActiveRoutineId = defRoutine?.id || null;
    setActiveRoutineIdState(resolvedActiveRoutineId);
    setRoutineSyncStatus('synced');

    const mappedMesocycles = (snap.mesocycles || []).map(m => fromCleanMesocycle(m, uid));
    setMesocycles(mappedMesocycles);

    const mappedWorkoutSets = snap.workoutSets.map(s => fromCleanWorkoutSet(s, uid));
    setWorkoutHistory(mappedWorkoutSets);
    const mappedExecuted = snap.executedWorkouts.map(w =>
      fromCleanExecutedWorkout(w, snap.workoutSets, uid)
    );
    const offlinePendingWorkouts = getOfflinePendingWorkouts(uid, false);
    const pendingWorkoutMap = new Map(offlinePendingWorkouts.map(p => [p.id, p.workout]));
    const mergedExecuted = [
      ...offlinePendingWorkouts.map(p => p.workout),
      ...mappedExecuted.filter(w => !pendingWorkoutMap.has(w.id)),
    ];
    setExecutedWorkoutsHistory(mergedExecuted);
    setPendingOfflineWorkoutsCount(offlinePendingWorkouts.length);
    setPendingOfflineSetsCount(getOfflinePendingSets(uid, false).length);

    const remoteInProgress = mappedExecuted.find(
      w => w.status === 'in_progress' && !pendingWorkoutMap.has(w.id)
    );
    if (remoteInProgress) {
      setActiveLiveWorkout(prev => prev ?? remoteInProgress);
      setHasRecoveredLiveSession(true);
    }

    const mappedCardio = snap.cardioSessions.map(fromCleanCardioSession);
    setCardioSessions(mappedCardio);

    setNotifications(snap.notifications.map(fromCleanNotification));

    let nextGlobalFoods = buildStaticFallbackGlobalFoods();
    let nextPersonalFoods: FoodItem[] = [];
    try {
      const catalogRes = await athleteRepo.listHybridFoods();
      const mappedGlobal = catalogRes.globalFoods.map(toFoodItemFromHybridRecord);
      nextPersonalFoods = catalogRes.personalFoods.map(toFoodItemFromHybridRecord);
      nextGlobalFoods = mappedGlobal.length > 0 ? mappedGlobal : nextGlobalFoods;
      setGlobalFoods(nextGlobalFoods);
      setPersonalFoods(nextPersonalFoods);
      setRuntimeFoodsCatalog([...nextPersonalFoods, ...nextGlobalFoods]);
    } catch {
      setGlobalFoods(nextGlobalFoods);
      setPersonalFoods([]);
      setRuntimeFoodsCatalog(nextGlobalFoods);
    }

    let nextGlobalExercises = buildStaticFallbackGlobalExercises();
    let nextPersonalExercises: HybridExerciseRecord[] = [];
    try {
      const exCatalogRes = await athleteRepo.listHybridExercises();
      nextGlobalExercises =
        exCatalogRes.globalExercises.length > 0
          ? exCatalogRes.globalExercises
          : nextGlobalExercises;
      nextPersonalExercises = exCatalogRes.personalExercises;
      setGlobalExercises(nextGlobalExercises);
      setPersonalExercises(nextPersonalExercises);
      setRuntimeExercisesCatalog([...nextPersonalExercises, ...nextGlobalExercises]);
    } catch {
      setGlobalExercises(nextGlobalExercises);
      setPersonalExercises([]);
      setRuntimeExercisesCatalog(nextGlobalExercises);
    }

    const syncedIso = new Date().toISOString();
    isOfflineHydratedRef.current = false;
    setLastSyncedAt(syncedIso);
    updateNetworkSyncState({ lastSyncedAt: syncedIso, isSyncing: false });

    void offlineStorage.saveSnapshot(uid, {
      uid,
      userRole: role,
      userProfile: mappedProfile,
      biometrics: mappedBiometrics,
      hasBiometricsConfigured: mappedHasBiometrics,
      biometricLogs: mappedBiometricLogs,
      athletePreferences: resolvedAthletePrefs,
      notificationPreferences: resolvedNotifPrefs,
      mealPartition: resolvedMealPart,
      customRoutines: mappedRoutines,
      activeRoutineId: resolvedActiveRoutineId,
      mesocycles: mappedMesocycles,
      workoutLogs: mergedExecuted,
      workoutHistory: mappedWorkoutSets,
      cardioSessions: mappedCardio,
      dailyLogs: mappedDailyLogs,
      mealLogs: mappedMealLogs,
      weeklyPlans: mappedPlans,
      recipes: mappedRecipes,
      shoppingList: mappedGroceries,
      globalFoods: nextGlobalFoods,
      personalFoods: nextPersonalFoods,
      globalExercises: nextGlobalExercises,
      personalExercises: nextPersonalExercises,
      lastSyncedAt: syncedIso,
    });

    setAuthStatus('authenticated');
    setAuthError(null);
    return mappedProfile;
  }, []);

  const applyOfflineSnapshot = useCallback((snapshot: OfflineUserSnapshot) => {
    const uid = snapshot.uid;
    isOfflineHydratedRef.current = true;

    setSessionUid(uid);
    setIsDemoMode(false);
    localStorage.setItem('vigor_is_demo', 'false');
    localStorage.removeItem('vigor_demo_user');

    setCurrentUser(snapshot.userProfile);
    setCurrentUserRole(snapshot.userRole || 'athlete');
    setUnverifiedEmail(null);

    setBiometrics(snapshot.biometrics || defaultBiometrics);
    setHasBiometricsConfigured(Boolean(snapshot.hasBiometricsConfigured));
    setBiometricLogs(snapshot.biometricLogs || []);
    setAthletePreferences(snapshot.athletePreferences || DEFAULT_ATHLETE_PREFERENCES);
    setNotificationPreferences(snapshot.notificationPreferences || initialNotificationPreferences);
    setMealPartition(snapshot.mealPartition || defaultMealPartition);

    setGroceries(snapshot.shoppingList || []);
    setMealLogs(snapshot.mealLogs || []);
    setDailyLogsByDate(snapshot.dailyLogs || {});
    setSelectedDate(prev => (prev === '2024-10-24' ? getTodayLocalDateString() : prev));
    const currentWeekStart = getWeekStartEnd(getTodayLocalDateString()).weekStart;
    setActiveWeekStart(prev => (prev === '2024-10-21' ? currentWeekStart : prev));

    setRecipes(snapshot.recipes || []);
    setMealPlans(snapshot.weeklyPlans || {});

    const routines = snapshot.customRoutines || [];
    setWorkoutRoutines(routines);
    const defRoutine =
      routines.find(r => r.id === snapshot.activeRoutineId) ||
      routines.find(r => r.isActive || r.isDefault) ||
      routines[0] ||
      null;
    setActiveRoutineIdState(defRoutine?.id || snapshot.activeRoutineId || null);
    setRoutineSyncStatus('synced');

    setMesocycles(snapshot.mesocycles || []);

    setWorkoutHistory(snapshot.workoutHistory || []);

    const offlinePendingWorkouts = getOfflinePendingWorkouts(uid, false);
    const pendingWorkoutMap = new Map(offlinePendingWorkouts.map(p => [p.id, p.workout]));
    const mergedExecuted = [
      ...offlinePendingWorkouts.map(p => p.workout),
      ...(snapshot.workoutLogs || []).filter(w => !pendingWorkoutMap.has(w.id)),
    ];
    setExecutedWorkoutsHistory(mergedExecuted);
    setPendingOfflineWorkoutsCount(offlinePendingWorkouts.length);
    setPendingOfflineSetsCount(getOfflinePendingSets(uid, false).length);

    setCardioSessions(snapshot.cardioSessions || []);

    const nextGlobalFoods =
      snapshot.globalFoods && snapshot.globalFoods.length > 0
        ? snapshot.globalFoods
        : buildStaticFallbackGlobalFoods();
    const nextPersonalFoods = snapshot.personalFoods || [];
    setGlobalFoods(nextGlobalFoods);
    setPersonalFoods(nextPersonalFoods);
    setRuntimeFoodsCatalog([...nextPersonalFoods, ...nextGlobalFoods]);

    const nextGlobalExercises =
      snapshot.globalExercises && snapshot.globalExercises.length > 0
        ? snapshot.globalExercises
        : buildStaticFallbackGlobalExercises();
    const nextPersonalExercises = snapshot.personalExercises || [];
    setGlobalExercises(nextGlobalExercises);
    setPersonalExercises(nextPersonalExercises);
    setRuntimeExercisesCatalog([...nextPersonalExercises, ...nextGlobalExercises]);

    setLastSyncedAt(snapshot.lastSyncedAt || null);
    updateNetworkSyncState({
      lastSyncedAt: snapshot.lastSyncedAt || null,
      isSyncing: false,
      pendingSyncCount: offlinePendingWorkouts.length + getOfflinePendingSets(uid, false).length,
    });
    void getUserQueueCount(uid).then(count => {
      setPendingQueueOpsCount(count);
    });

    setAuthStatus('authenticated');
    setAuthError(null);
  }, []);

  const refreshUserClaims = async (): Promise<UserRole> => {
    if (!sessionUid || isDemoMode) {
      setCurrentUserRole('athlete');
      return 'athlete';
    }
    try {
      const me = await authRepo.getMe();
      const verifiedRole = resolveUserRole(me.user ?? me.actor);
      setCurrentUserRole(verifiedRole);
      return verifiedRole;
    } catch {
      return 'athlete';
    }
  };

  const handleHostedCallbackRoute = useCallback(
    async (route: ParsedAppRoute, isStillMounted: () => boolean = () => true) => {
      const attemptKey = `${route.pathname}${route.search}`;
      if (callbackAttemptedRef.current === attemptKey) {
        return;
      }
      callbackAttemptedRef.current = attemptKey;

      setIsDemoMode(false);
      localStorage.setItem('vigor_is_demo', 'false');
      setAuthStatus('initializing');
      setAuthError(null);

      try {
        const me = await authRepo.getMe();
        if (!isStillMounted()) return;
        const uid = extractSessionUid(me);
        if (!uid) {
          throw new CleanSlateRepositoryError('UNAUTHENTICATED', 'Sesión sin UID.', 401);
        }

        const profile = await hydrateRemoteWorkspace(uid, me.user ?? me.actor);
        if (!isStillMounted()) return;

        const targetPath: NavigationPath =
          profile.onboardingCompleted === false
            ? 'onboarding'
            : resolveTargetPathFromSafeNext(route.safeNextPath);

        syncToRootWithHash(targetPath);
        setRedirectPath(null);
        setPathIfChanged(targetPath);
      } catch {
        if (!isStillMounted()) return;
        setSessionUid(null);
        setCurrentUser(null);
        setCurrentUserRole('athlete');
        setAuthStatus('unauthenticated');
        setAuthError(null);
        syncToRootWithHash('login');
        setPathIfChanged('login');
      }
    },
    [hydrateRemoteWorkspace, setPathIfChanged, syncToRootWithHash]
  );

  // Initial Auth Session Hydration (HTTP HMAC Session Cookie)
  useEffect(() => {
    let isMounted = true;
    const isStillMounted = () => isMounted;

    const initAuthSession = async () => {
      const route = typeof window !== 'undefined' ? resolveEffectiveAuthRoute() : null;

      // 1. Handle `/auth/callback` legacy return route cleanly
      if (route?.routeId === 'auth-callback') {
        await handleHostedCallbackRoute(route, isStillMounted);
        return;
      }

      // 2. Explicit local Demo Mode
      const isExplicitDemo = localStorage.getItem('vigor_is_demo') === 'true';
      const savedDemo = localStorage.getItem('vigor_demo_user');
      if (isExplicitDemo && savedDemo && route?.routeId !== 'accept-invitation') {
        try {
          const parsed = JSON.parse(savedDemo);
          if (parsed?.id) {
            if (!isMounted) return;
            setSessionUid(null);
            setCurrentUser(parsed);
            setCurrentUserRole('athlete');
            setIsDemoMode(true);
            setAuthStatus('authenticated');
            setAuthError(null);
            return;
          }
        } catch {}
      }

      // 3. Offline fast-boot or existing HTTP HMAC session cookie (`GET /api/v1/auth/me`)
      const tryOfflineFallbackBoot = async (): Promise<boolean> => {
        const savedUid = getActiveOfflineUid();
        if (!savedUid) return false;
        const snapshot = await offlineStorage.loadSnapshot(savedUid);
        if (!snapshot || !snapshot.userProfile) return false;
        if (!isMounted) return true;
        applyOfflineSnapshot(snapshot);
        if (route?.routeId === 'accept-invitation') {
          setPathIfChanged('aceptar-invitacion');
        } else if (route?.routeId === 'auth-login') {
          const targetPath: NavigationPath =
            snapshot.userProfile.onboardingCompleted === false
              ? 'onboarding'
              : resolveTargetPathFromSafeNext(route.safeNextPath);
          syncToRootWithHash(targetPath);
          setPathIfChanged(targetPath);
        }
        return true;
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const bootedOffline = await tryOfflineFallbackBoot();
        if (bootedOffline) return;
      }

      try {
        const me = await authRepo.getMe();
        if (!isMounted) return;
        const uid = extractSessionUid(me);
        if (!uid) {
          throw new CleanSlateRepositoryError('UNAUTHENTICATED', 'Sesión sin UID.', 401);
        }
        const profile = await hydrateRemoteWorkspace(uid, me.user ?? me.actor);
        if (!isMounted) return;
        if (route?.routeId === 'accept-invitation') {
          setPathIfChanged('aceptar-invitacion');
        } else if (route?.routeId === 'auth-login') {
          const targetPath: NavigationPath =
            profile.onboardingCompleted === false
              ? 'onboarding'
              : resolveTargetPathFromSafeNext(route.safeNextPath);
          syncToRootWithHash(targetPath);
          setPathIfChanged(targetPath);
        }
      } catch (err) {
        if (!isMounted) return;
        if (err instanceof CleanSlateRepositoryError && err.code === 'EMAIL_VERIFICATION_REQUIRED') {
          setUnverifiedEmail(null);
          setCurrentUser(null);
          setAuthStatus('email_verification_required');
          setAuthError(null);
          return;
        }

        // Resilient offline boot on genuine network/connectivity failures
        if (isOfflineOrNetworkFailure(err)) {
          const bootedOffline = await tryOfflineFallbackBoot();
          if (bootedOffline) return;
        } else {
          // Real server 401/403 rejection — purge any stale offline snapshot and sync queue
          void clearAllOfflineSnapshots();
          void clearAllSyncQueues();
          setPendingQueueOpsCount(0);
          resetNetworkSyncState();
        }

        // Anonymous landing or unauthenticated session — never trap landing in error wall
        if (!isNetworkOrUnavailableError(err)) {
          console.warn('Session check status:', err);
        }
        setSessionUid(null);
        setCurrentUser(null);
        setCurrentUserRole('athlete');
        setIsDemoMode(false);
        localStorage.removeItem('vigor_is_demo');
        localStorage.removeItem('vigor_auth_user');
        localStorage.removeItem('vigor_demo_user');
        setAuthStatus('unauthenticated');
        setAuthError(null);
        if (route?.routeId === 'accept-invitation') {
          setPathIfChanged('aceptar-invitacion');
        } else if (route?.routeId === 'auth-login') {
          syncToRootWithHash('login');
          setPathIfChanged('login');
        }
      }
    };

    void initAuthSession();

    const handleRuntimeAuthNavigation = () => {
      if (!isMounted || isSyncingRouteRef.current) return;
      isSyncingRouteRef.current = true;
      try {
        const route = resolveEffectiveAuthRoute();
        if (route.routeId === 'accept-invitation') {
          setPathIfChanged('aceptar-invitacion');
        } else if (route.routeId === 'legal') {
          setPathIfChanged(resolveLegalPathFromPathname(route.pathname));
        } else if (route.routeId === 'auth-callback') {
          void handleHostedCallbackRoute(route, isStillMounted);
        } else if (route.routeId === 'auth-login' && window.location.pathname !== '/') {
          syncToRootWithHash('login');
          setPathIfChanged('login');
        }
      } finally {
        isSyncingRouteRef.current = false;
      }
    };

    window.addEventListener('popstate', handleRuntimeAuthNavigation);
    window.addEventListener(ROUTE_CHANGE_EVENT, handleRuntimeAuthNavigation);

    return () => {
      isMounted = false;
      window.removeEventListener('popstate', handleRuntimeAuthNavigation);
      window.removeEventListener(ROUTE_CHANGE_EVENT, handleRuntimeAuthNavigation);
    };
  }, [applyOfflineSnapshot, handleHostedCallbackRoute, hydrateRemoteWorkspace, setPathIfChanged, syncToRootWithHash]);

  // Synchronize local state backup for offline demo resilience and user isolation
  useEffect(() => {
    if (currentUser && !isDemoMode) {
      localStorage.setItem('vigor_auth_user', JSON.stringify(currentUser));
    } else if (!currentUser) {
      localStorage.removeItem('vigor_auth_user');
    }
  }, [currentUser, isDemoMode]);

  useEffect(() => {
    if (isDemoMode && currentUser?.id) {
      localStorage.setItem(`vigor_groceries_${currentUser.id}`, JSON.stringify(groceries));
    }
  }, [groceries, isDemoMode, currentUser?.id]);

  useEffect(() => {
    if (isDemoMode && currentUser?.id) {
      localStorage.setItem(`vigor_meal_logs_${currentUser.id}`, JSON.stringify(mealLogs));
    }
  }, [mealLogs, isDemoMode, currentUser?.id]);

  useEffect(() => {
    if (isDemoMode && currentUser?.id) {
      localStorage.setItem(`vigor_cardio_sessions_${currentUser.id}`, JSON.stringify(cardioSessions));
    }
  }, [cardioSessions, isDemoMode, currentUser?.id]);

  useEffect(() => {
    if (currentUser?.id) {
      const scopeKey = isDemoMode
        ? `vigor_notif_prefs_${currentUser.id}`
        : `vigor_notif_prefs_uid_${currentUser.id}`;
      localStorage.setItem(scopeKey, JSON.stringify(notificationPreferences));
    }
  }, [notificationPreferences, currentUser?.id, isDemoMode]);

  useEffect(() => {
    if (currentUser?.id) {
      const scopeKey = isDemoMode
        ? `vigor_meal_partition_${currentUser.id}`
        : `vigor_meal_partition_uid_${currentUser.id}`;
      localStorage.setItem(scopeKey, JSON.stringify(mealPartition));
    }
  }, [mealPartition, currentUser?.id, isDemoMode]);

  const persistAndApplyRestState = useCallback((nextState: PersistedRestTimerState) => {
    restTimerMetaRef.current = nextState;
    savePersistedRestTimerState(nextState);
    setRestTargetSeconds(nextState.restDurationSeconds);
    setIsRestTimerRunning(nextState.isRestTimerRunning);
    setRestTimerSeconds(computeRestRemainingSeconds(nextState));
  }, []);

  const startRestTimer = useCallback(
    (durationSeconds: number = 90) => {
      const clampedDuration = Math.max(5, Math.min(600, Math.round(durationSeconds || 90)));
      const now = Date.now();
      setIsRestCompletedAlert(false);
      persistAndApplyRestState({
        restTargetEndAt: now + clampedDuration * 1000,
        restRemainingOnPauseMs: null,
        restDurationSeconds: clampedDuration,
        isRestTimerRunning: true,
        alertFiredForTargetAt: null,
      });
    },
    [persistAndApplyRestState]
  );

  const syncRestTimerFromClock = useCallback(() => {
    const current = restTimerMetaRef.current;
    if (!current.isRestTimerRunning || current.restTargetEndAt === null) {
      return;
    }

    const now = Date.now();
    const remainingMs = current.restTargetEndAt - now;
    if (remainingMs <= 0) {
      const shouldNotify = current.alertFiredForTargetAt !== current.restTargetEndAt;
      const completedTargetAt = current.restTargetEndAt;
      persistAndApplyRestState({
        ...current,
        restTargetEndAt: null,
        restRemainingOnPauseMs: 0,
        isRestTimerRunning: false,
        alertFiredForTargetAt: completedTargetAt,
      });
      if (shouldNotify) {
        setIsRestCompletedAlert(true);
        playRestCompletionAlert();
        showToast('¡Descanso completado! Hora de tu siguiente serie.', 'success');
      }
      return;
    }

    const nextSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    setRestTimerSeconds(prev => (prev === nextSeconds ? prev : nextSeconds));
  }, [persistAndApplyRestState, showToast]);

  // Rest Timer Timestamp Sync + Immediate Unlock Resync (visibilitychange / focus / pageshow)
  useEffect(() => {
    syncRestTimerFromClock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncRestTimerFromClock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', syncRestTimerFromClock);
    window.addEventListener('pageshow', syncRestTimerFromClock);

    let interval: ReturnType<typeof setInterval> | undefined;
    if (isRestTimerRunning) {
      interval = setInterval(syncRestTimerFromClock, 500);
    }

    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', syncRestTimerFromClock);
      window.removeEventListener('pageshow', syncRestTimerFromClock);
    };
  }, [isRestTimerRunning, syncRestTimerFromClock]);

  // Explicit Template Loader
  const loadDemoTemplates = async () => {
    if (sessionUid && !isDemoMode) {
      showToast('Importando plantilla maestra a tu cuenta VigorCore...');
      try {
        await athleteRepo.syncGroceries(
          sessionUid,
          templateGroceries.map(g => toCleanGrocery({ ...g, origin: 'manual' })),
          { replaceExisting: false }
        );
        const targetDate = selectedDate || getTodayLocalDateString();
        const createdLogs: MealLogItem[] = [];
        for (const log of templateMealLogs) {
          const timePart = log.dateTime.includes('T') ? log.dateTime.split('T')[1].slice(0, 5) : '12:00';
          const shiftedLog: Omit<MealLogItem, 'id'> = {
            ...log,
            dateTime: `${targetDate}T${timePart}`,
          };
          const saved = await athleteRepo.logMeal(sessionUid, toCleanMealLog(shiftedLog));
          createdLogs.push(fromCleanMealLog(saved));
        }
        setGroceries(prev => {
          const existingIds = new Set(prev.map(i => i.id));
          const additions = templateGroceries.filter(t => !existingIds.has(t.id));
          return [...additions, ...prev];
        });
        setMealLogs(prev => [...createdLogs, ...prev]);
        showToast('¡Plantilla de comidas e insumos importada correctamente!', 'success');
      } catch (err: any) {
        showToast(err?.message || 'Error al importar plantillas en el servidor.', 'warning');
      }
    } else {
      setGroceries(templateGroceries);
      setMealLogs(templateMealLogs);
      showToast('Plantilla de demostración cargada localmente');
    }
  };

  const completeCatalystSession = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    try {
      setIsDemoMode(false);
      localStorage.setItem('vigor_is_demo', 'false');
      const me = await authRepo.getMe();
      const uid = extractSessionUid(me);
      if (!uid) {
        throw new CleanSlateRepositoryError(
          'INVALID_SESSION_RESPONSE',
          'La sesión activa no contiene UID de usuario.',
          401
        );
      }

      const profile = await hydrateRemoteWorkspace(uid, me.user ?? me.actor);
      const targetPath: NavigationPath =
        profile.onboardingCompleted === false
          ? 'onboarding'
          : redirectPath && isPrivatePath(redirectPath)
          ? redirectPath
          : 'dashboard-nutricional';

      setRedirectPath(null);
      syncToRootWithHash(targetPath);
      setPathIfChanged(targetPath);
      showToast('¡Sesión verificada en VigorCore!', 'success');
      return { success: true };
    } catch (err: any) {
      if (err instanceof CleanSlateRepositoryError && err.code === 'EMAIL_VERIFICATION_REQUIRED') {
        setUnverifiedEmail(null);
        setCurrentUser(null);
        setAuthStatus('email_verification_required');
        setAuthError(null);
        return {
          success: false,
          error: 'Tu correo electrónico aún requiere verificación.',
        };
      }
      const message =
        err?.message || 'No hay una sesión activa. Inicia sesión con tu correo y contraseña.';
      setAuthError(message);
      return { success: false, error: message };
    }
  }, [hydrateRemoteWorkspace, redirectPath, setPathIfChanged, showToast, syncToRootWithHash]);

  const loginWithGoogle = async (): Promise<{ success: boolean; error?: string }> => {
    return {
      success: false,
      error: 'Inicia sesión con tu correo electrónico y contraseña de VigorCore.',
    };
  };

  const loginWithEmail = async (
    email: string,
    password: string,
    options?: { onWakingUp?: () => void }
  ): Promise<{ success: boolean; error?: string; verificationRequired?: boolean }> => {
    try {
      setIsDemoMode(false);
      localStorage.setItem('vigor_is_demo', 'false');
      setAuthError(null);

      const sessionResult = await authRepo.login(email, password, {
        onColdStartRetry: () => options?.onWakingUp?.(),
      });
      const uid = extractSessionUid(sessionResult);
      if (!uid) {
        throw new CleanSlateRepositoryError(
          'INVALID_SESSION_RESPONSE',
          'La sesión devuelta por el servidor no contiene UID de usuario.',
          502
        );
      }

      const profile = await hydrateRemoteWorkspace(uid, sessionResult.user ?? sessionResult.actor);
      const targetPath: NavigationPath =
        profile.onboardingCompleted === false
          ? 'onboarding'
          : redirectPath && isPrivatePath(redirectPath)
          ? redirectPath
          : 'dashboard-nutricional';

      setRedirectPath(null);
      syncToRootWithHash(targetPath);
      setPathIfChanged(targetPath);
      showToast('¡Sesión iniciada correctamente!', 'success');
      return { success: true, verificationRequired: false };
    } catch (err: any) {
      if (err instanceof CleanSlateRepositoryError && err.code === 'EMAIL_VERIFICATION_REQUIRED') {
        setUnverifiedEmail(email.trim() || null);
        setCurrentUser(null);
        setAuthStatus('email_verification_required');
        setAuthError(null);
        return {
          success: false,
          verificationRequired: true,
          error: 'Tu correo electrónico aún requiere verificación.',
        };
      }
      const message = err?.message || 'Correo o contraseña incorrectos.';
      setAuthError(message);
      return {
        success: false,
        error: message,
      };
    }
  };

  const registerWithInvitation = async (input: {
    inviteId: string;
    token: string;
    password: string;
    displayName?: string;
    acceptedTerms: boolean;
  }): Promise<{ success: boolean; assignedRole?: UserRole; error?: string }> => {
    try {
      setIsDemoMode(false);
      localStorage.setItem('vigor_is_demo', 'false');
      setAuthError(null);

      const sessionResult = await authRepo.registerWithInvite(input);
      const uid = extractSessionUid(sessionResult);
      if (!uid) {
        throw new CleanSlateRepositoryError(
          'INVALID_SESSION_RESPONSE',
          'El servidor no devolvió un UID de usuario tras activar la invitación.',
          502
        );
      }

      const profile = await hydrateRemoteWorkspace(uid, sessionResult.user ?? sessionResult.actor);
      const assignedRole =
        resolveUserRole(sessionResult.user ?? sessionResult.actor) || (sessionResult.assignedRole as UserRole);
      setCurrentUserRole(assignedRole);

      const targetPath: NavigationPath =
        profile.onboardingCompleted === false
          ? 'onboarding'
          : assignedRole === 'admin' || assignedRole === 'superadmin'
            ? 'admin-usuarios'
            : 'dashboard-nutricional';

      setRedirectPath(null);
      syncToRootWithHash(targetPath);
      setPathIfChanged(targetPath);
      showToast(`¡Cuenta activada con rol [${assignedRole}]!`, 'success');
      return { success: true, assignedRole };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'No se pudo activar la invitación.',
      };
    }
  };

  const registerWithEmail = async (
    _email: string,
    _password: string,
    _fullName: string,
    _role: 'Atleta Pro' | 'Coach' | 'Nutricionista' = 'Atleta Pro'
  ): Promise<{ success: boolean; error?: string }> => {
    return {
      success: false,
      error:
        'El registro público abierto está deshabilitado. Activa tu cuenta usando tu código o enlace de invitación.',
    };
  };

  const resetPassword = async (_email: string): Promise<{ success: boolean; error?: string }> => {
    return {
      success: false,
      error:
        'Solicita el restablecimiento de contraseña a un administrador de VigorCore.',
    };
  };

  const changePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (isDemoMode || !sessionUid) {
      return {
        success: false,
        error: 'El cambio de contraseña requiere una sesión autenticada con contraseña.',
      };
    }
    if (currentUser?.authProvider === 'google.com') {
      return {
        success: false,
        error: 'Tu cuenta está vinculada con Google y no usa contraseña local.',
      };
    }
    try {
      const result = await authRepo.changePassword(currentPassword, newPassword);
      const updatedUser = result.user ?? result.actor;
      if (updatedUser) {
        setCurrentUser(prev => ({
          ...fromCleanProfile(updatedUser as unknown as UserAccountModel),
          ...(prev?.acceptedTermsAt ? { acceptedTermsAt: prev.acceptedTermsAt } : {}),
        }));
      }
      showToast('Contraseña actualizada de forma segura', 'success');
      return { success: true };
    } catch (err: any) {
      const message = err?.message || 'No se pudo actualizar la contraseña.';
      return { success: false, error: message };
    }
  };

  const checkEmailVerification = async (): Promise<{ verified: boolean; error?: string }> => {
    try {
      const me = await authRepo.getMe();
      const uid = extractSessionUid(me);
      if (!uid) {
        return { verified: false, error: 'No se pudo identificar la cuenta verificada.' };
      }
      await hydrateRemoteWorkspace(uid, me.user ?? me.actor);
      showToast('¡Correo verificado con éxito! Sesión activa en VigorCore.', 'success');
      return { verified: true };
    } catch (err: any) {
      return {
        verified: false,
        error: err?.message || 'Aún no hemos detectado la confirmación del correo en el servidor.',
      };
    }
  };

  const sendVerificationEmail = async (): Promise<{ success: boolean; error?: string }> => {
    return {
      success: false,
      error:
        'Contacta al administrador de VigorCore para verificar o activar tu cuenta.',
    };
  };

  const startDemoMode = (
    role: 'Atleta Pro' | 'Coach' | 'Nutricionista' = 'Atleta Pro',
    name: string = 'Camilo R. (Demo)',
    email: string = 'camilo@vigor.co'
  ) => {
    if (sessionUid && !isDemoMode) {
      authRepo.logout().catch(() => {});
    }
    setSessionUid(null);
    setIsDemoMode(true);
    localStorage.setItem('vigor_is_demo', 'true');
    const demoId = name.toLowerCase().includes('sof') ? 'demo_sofia' : 'demo_camilo';
    const demoProfile: UserProfile = {
      id: demoId,
      name,
      email,
      avatarUrl: DEFAULT_AVATAR_URL,
      role,
      location: 'Bogotá (UTC-5)',
      joinedDate: 'Octubre 2024',
      onboardingCompleted: true,
      onboardingStep: 6,
      goal: 'ganancia_muscular',
    };
    setCurrentUser(demoProfile);
    setCurrentUserRole('athlete');

    const savedGroceries = localStorage.getItem(`vigor_groceries_${demoId}`);
    setGroceries(savedGroceries ? JSON.parse(savedGroceries) : templateGroceries);

    const savedMealLogs = localStorage.getItem(`vigor_meal_logs_${demoId}`);
    setMealLogs(savedMealLogs ? JSON.parse(savedMealLogs) : templateMealLogs);

    const savedDailyLogs = localStorage.getItem(`vigor_daily_logs_${demoId}`);
    if (savedDailyLogs) {
      try {
        setDailyLogsByDate(JSON.parse(savedDailyLogs));
      } catch {
        setDailyLogsByDate({
          '2024-10-24': { date: '2024-10-24', waterLiters: 2.0, fastingDeclared: false, notes: '' },
        });
      }
    } else {
      setDailyLogsByDate({
        '2024-10-24': { date: '2024-10-24', waterLiters: 2.0, fastingDeclared: false, notes: '' },
      });
    }

    const savedCardio = localStorage.getItem(`vigor_cardio_sessions_${demoId}`);
    setCardioSessions(savedCardio ? JSON.parse(savedCardio) : initialCardioSessions);

    const savedNotif = localStorage.getItem(`vigor_notif_prefs_${demoId}`);
    setNotificationPreferences(savedNotif ? JSON.parse(savedNotif) : initialNotificationPreferences);

    const savedMeal = localStorage.getItem(`vigor_meal_partition_${demoId}`);
    setMealPartition(savedMeal ? JSON.parse(savedMeal) : defaultMealPartition);

    const savedRoutines = localStorage.getItem(`vigor_workout_routines_${demoId}`);
    if (savedRoutines) {
      try {
        setWorkoutRoutines(JSON.parse(savedRoutines));
      } catch {
        setWorkoutRoutines([instantiateRoutineFromTemplate('template_torso_pierna_4d', demoId)]);
      }
    } else {
      const defaultDemo = instantiateRoutineFromTemplate('template_torso_pierna_4d', demoId);
      setWorkoutRoutines([defaultDemo]);
      localStorage.setItem(`vigor_workout_routines_${demoId}`, JSON.stringify([defaultDemo]));
    }
    const savedActive = localStorage.getItem(`vigor_active_routine_${demoId}`);
    localStorage.setItem(`vigor_active_routine_${demoId}`, savedActive || '');
    setActiveRoutineIdState(savedActive || null);
    setRoutineSyncStatus('synced');

    const savedMesocycles = localStorage.getItem(`vigor_mesocycles_${demoId}`);
    if (savedMesocycles) {
      try {
        const parsed = JSON.parse(savedMesocycles);
        setMesocycles(Array.isArray(parsed) ? parsed : []);
      } catch {
        setMesocycles([]);
      }
    } else {
      setMesocycles([]);
    }

    const savedExecuted = localStorage.getItem(`vigor_executed_workouts_${demoId}`);
    if (savedExecuted) {
      try {
        setExecutedWorkoutsHistory(JSON.parse(savedExecuted));
      } catch {
        setExecutedWorkoutsHistory(createDemoExecutedWorkoutsHistory(demoId));
      }
    } else {
      const demoHistory = createDemoExecutedWorkoutsHistory(demoId);
      setExecutedWorkoutsHistory(demoHistory);
      localStorage.setItem(`vigor_executed_workouts_${demoId}`, JSON.stringify(demoHistory));
    }

    setHasBiometricsConfigured(true);
    const savedBioLogs = localStorage.getItem(`vigor_biometric_logs_${demoId}`);
    if (savedBioLogs) {
      try {
        setBiometricLogs(JSON.parse(savedBioLogs));
      } catch {
        setBiometricLogs([]);
      }
    } else {
      const seededLogs: BiometricLogEntry[] = [
        { id: 'bio_seed_4', date: '2024-10-24', recordedAt: '2024-10-24T08:00:00.000Z', weightKg: 74.5, bodyFatPct: 15.2, heightCm: 178, notes: 'Control matutino en ayunas' },
        { id: 'bio_seed_3', date: '2024-10-17', recordedAt: '2024-10-17T08:00:00.000Z', weightKg: 74.9, bodyFatPct: 15.5, heightCm: 178 },
        { id: 'bio_seed_2', date: '2024-10-10', recordedAt: '2024-10-10T08:00:00.000Z', weightKg: 75.4, bodyFatPct: 15.8, heightCm: 178 },
        { id: 'bio_seed_1', date: '2024-10-03', recordedAt: '2024-10-03T08:00:00.000Z', weightKg: 76.0, bodyFatPct: 16.1, heightCm: 178 },
      ];
      setBiometricLogs(seededLogs);
      localStorage.setItem(`vigor_biometric_logs_${demoId}`, JSON.stringify(seededLogs));
    }
    setSelectedDate('2024-10-24');

    let demoRecipes: Recipe[] = TEMPLATE_RECIPES;
    const savedDemoRecipes = localStorage.getItem('vigor_recipes_demo');
    if (savedDemoRecipes) {
      try {
        const parsed = JSON.parse(savedDemoRecipes) as Recipe[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          demoRecipes = parsed;
        }
      } catch {}
    }
    setRecipes(demoRecipes);

    const savedDemoPlans = localStorage.getItem('vigor_meal_plans_demo');
    let restoredDemoPlans: Record<string, WeeklyMealPlan> | null = null;
    if (savedDemoPlans) {
      try {
        const parsed = JSON.parse(savedDemoPlans) as Record<string, WeeklyMealPlan>;
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          restoredDemoPlans = parsed;
        }
      } catch {}
    }
    if (restoredDemoPlans) {
      setMealPlans(restoredDemoPlans);
    } else {
      const { weekStart, weekEnd } = getWeekStartEnd(getTodayLocalDateString());
      const demoPlan = createDefaultWeeklyPlan(weekStart, weekEnd, demoId, demoRecipes);
      setMealPlans({
        [weekStart]: demoPlan,
        [demoPlan.id]: demoPlan,
      });
    }

    localStorage.setItem('vigor_demo_user', JSON.stringify(demoProfile));
    const demoGlobal = buildStaticFallbackGlobalFoods();
    const demoPersonal = loadDemoPersonalFoods();
    setGlobalFoods(demoGlobal);
    setPersonalFoods(demoPersonal);
    setRuntimeFoodsCatalog([...demoPersonal, ...demoGlobal]);
    setAuthStatus('authenticated');
    setAuthError(null);

    const target = redirectPath && isPrivatePath(redirectPath) ? redirectPath : 'dashboard-nutricional';
    setRedirectPath(null);
    setCurrentPath(target);
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${target}`;
    }

    showToast(`Modo Demostración activo como ${name} (${role})`);
  };

  const logout = async (): Promise<{ success: boolean; error?: string }> => {
    if (isLoggingOut) {
      return { success: false, error: 'Cierre de sesión ya en curso' };
    }
    setIsLoggingOut(true);

    try {
      if (sessionUid && !isDemoMode) {
        await authRepo.logout().catch(() => {});
      }

      await clearAllOfflineSnapshots();
      await clearAllSyncQueues();
      setPendingQueueOpsCount(0);
      setPendingOfflineSetsCount(0);
      setPendingOfflineWorkoutsCount(0);
      resetNetworkSyncState();
      isOfflineHydratedRef.current = false;
      setLastSyncedAt(null);

      setSessionUid(null);
      setCurrentUser(null);
      setCurrentUserRole('athlete');
      setUnverifiedEmail(null);
      setIsDemoMode(false);
      setAuthStatus('unauthenticated');
      setAuthError(null);

      localStorage.removeItem('vigor_is_demo');
      localStorage.removeItem('vigor_auth_user');
      localStorage.removeItem('vigor_demo_user');
      localStorage.removeItem(LIVE_SESSION_STORAGE_KEY);
      if (sessionUid) {
        localStorage.removeItem(`vigor_deload_flag_${sessionUid}`);
      }
      if (currentUser?.id) {
        localStorage.removeItem(`vigor_deload_flag_${currentUser.id}`);
      }
      setSessionDeloadFlag(false);
      clearPersistedRestTimerState();
      setIsRestCompletedAlert(false);
      persistAndApplyRestState({ ...DEFAULT_REST_TIMER_STATE });

      setGroceries([]);
      setMealLogs([]);
      setDailyLogsByDate({});
      setSelectedDate(getTodayLocalDateString());
      setCardioSessions([]);
      setWorkoutHistory([]);
      setWorkoutRoutines([]);
      setMesocycles([]);
      setExecutedWorkoutsHistory([]);
      setActiveLiveWorkout(null);
      setActiveRoutineIdState(null);
      setRoutineSyncStatus('idle');
      setRecipes([]);
      setMealPlans({});
      setNotifications([]);
      setBiometricLogs([]);
      setHasBiometricsConfigured(false);
      const fallbackGlobal = buildStaticFallbackGlobalFoods();
      setGlobalFoods(fallbackGlobal);
      setPersonalFoods([]);
      setRuntimeFoodsCatalog(fallbackGlobal);

      setRedirectPath(null);
      syncToRootWithHash('login');
      setPathIfChanged('login');

      showToast('Sesión cerrada correctamente', 'info');
      return { success: true };
    } catch (err: any) {
      console.error('Error during logout:', err);
      showToast(`Error al cerrar sesión: ${err?.message || 'Error de red'}`, 'warning');
      return { success: false, error: err?.message || 'Error al cerrar sesión' };
    } finally {
      setIsLoggingOut(false);
    }
  };

  // Sync active hybrid catalog into runtime nutritionMath lookup
  useEffect(() => {
    setRuntimeFoodsCatalog(hybridFoods);
  }, [hybridFoods]);

  const refreshFoodsCatalog = useCallback(async (): Promise<FoodItem[]> => {
    if (isDemoMode || !sessionUid) {
      const demoGlobal = buildStaticFallbackGlobalFoods();
      const demoPersonal = loadDemoPersonalFoods();
      setGlobalFoods(demoGlobal);
      setPersonalFoods(demoPersonal);
      const combined = [...demoPersonal, ...demoGlobal];
      setRuntimeFoodsCatalog(combined);
      return combined;
    }

    setFoodsCatalogLoading(true);
    try {
      const res = await athleteRepo.listHybridFoods();
      const mappedGlobal = res.globalFoods.map(toFoodItemFromHybridRecord);
      const mappedPersonal = res.personalFoods.map(toFoodItemFromHybridRecord);
      const nextGlobal = mappedGlobal.length > 0 ? mappedGlobal : buildStaticFallbackGlobalFoods();
      setGlobalFoods(nextGlobal);
      setPersonalFoods(mappedPersonal);
      const combined = [...mappedPersonal, ...nextGlobal];
      setRuntimeFoodsCatalog(combined);
      return combined;
    } catch (err: any) {
      showToast(err?.message || 'No se pudo actualizar el catálogo de alimentos.', 'warning');
      return hybridFoods;
    } finally {
      setFoodsCatalogLoading(false);
    }
  }, [hybridFoods, isDemoMode, sessionUid, showToast]);

  const createPersonalFood = useCallback(
    async (input: HybridFoodInput): Promise<FoodItem> => {
      if (isDemoMode || !sessionUid) {
        const created = toFoodItemFromHybridRecord({
          id: input.id || `food_demo_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
          name: input.name.trim(),
          category: input.category,
          caloriesPer100g: input.caloriesPer100g,
          proteinPer100g: input.proteinPer100g,
          carbsPer100g: input.carbsPer100g,
          fatsPer100g: input.fatsPer100g,
          sourceLabel: 'Personal',
          origin: 'personal',
          createdAt: new Date().toISOString(),
        });
        setPersonalFoods(prev => {
          const next = [created, ...prev.filter(f => f.id !== created.id)];
          try {
            localStorage.setItem(DEMO_PERSONAL_FOODS_KEY, JSON.stringify(next));
          } catch {}
          setRuntimeFoodsCatalog([...next, ...globalFoods]);
          return next;
        });
        showToast('Ingrediente guardado en Mis Alimentos', 'success');
        return created;
      }

      const clientFoodId =
        input.id?.trim() || `food_pers_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const cleanInput: HybridFoodInput = { ...input, id: clientFoodId };
      const optimisticFood = toFoodItemFromHybridRecord({
        id: clientFoodId,
        name: input.name.trim(),
        category: input.category,
        caloriesPer100g: input.caloriesPer100g,
        proteinPer100g: input.proteinPer100g,
        carbsPer100g: input.carbsPer100g,
        fatsPer100g: input.fatsPer100g,
        sourceLabel: 'Personal',
        origin: 'personal',
        createdAt: new Date().toISOString(),
      });

      const previousFoods = personalFoods;
      setPersonalFoods(prev => {
        const next = [optimisticFood, ...prev.filter(f => f.id !== optimisticFood.id)];
        setRuntimeFoodsCatalog([...next, ...globalFoods]);
        return next;
      });

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'personalFoods',
          entityId: clientFoodId,
          method: 'UPSERT',
          createdLocally: true,
          payload: cleanInput,
        });
        showToast('Ingrediente guardado localmente · Se sincronizará al volver online', 'info');
        return optimisticFood;
      }

      try {
        const record = await athleteRepo.createPersonalFood(cleanInput);
        const created = toFoodItemFromHybridRecord(record);
        setPersonalFoods(prev => {
          const next = [created, ...prev.filter(f => f.id !== clientFoodId && f.id !== created.id)];
          setRuntimeFoodsCatalog([...next, ...globalFoods]);
          return next;
        });
        showToast('Ingrediente guardado en Mis Alimentos', 'success');
        return created;
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'personalFoods',
            entityId: clientFoodId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanInput,
          });
          showToast('Ingrediente guardado localmente · Se sincronizará al volver online', 'info');
          return optimisticFood;
        }
        setPersonalFoods(previousFoods);
        setRuntimeFoodsCatalog([...previousFoods, ...globalFoods]);
        throw err;
      }
    },
    [enqueueMutationOffline, globalFoods, isDemoMode, personalFoods, sessionUid, showToast]
  );

  const deletePersonalFood = useCallback(
    async (foodId: string): Promise<void> => {
      if (isDemoMode || !sessionUid) {
        setPersonalFoods(prev => {
          const next = prev.filter(f => f.id !== foodId);
          try {
            localStorage.setItem(DEMO_PERSONAL_FOODS_KEY, JSON.stringify(next));
          } catch {}
          setRuntimeFoodsCatalog([...next, ...globalFoods]);
          return next;
        });
        showToast('Ingrediente eliminado de Mis Alimentos', 'info');
        return;
      }

      const previousFoods = personalFoods;
      setPersonalFoods(prev => {
        const next = prev.filter(f => f.id !== foodId);
        setRuntimeFoodsCatalog([...next, ...globalFoods]);
        return next;
      });

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'personalFoods',
          entityId: foodId,
          method: 'DELETE',
          payload: { id: foodId },
        });
        showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }

      try {
        await athleteRepo.deletePersonalFood(foodId);
        showToast('Ingrediente eliminado de Mis Alimentos', 'info');
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'personalFoods',
            entityId: foodId,
            method: 'DELETE',
            payload: { id: foodId },
          });
          showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
          return;
        }
        setPersonalFoods(previousFoods);
        setRuntimeFoodsCatalog([...previousFoods, ...globalFoods]);
        throw err;
      }
    },
    [enqueueMutationOffline, globalFoods, isDemoMode, personalFoods, sessionUid, showToast]
  );

  const estimateFoodWithAi = useCallback(
    async (name: string): Promise<AiEstimateFoodResult> => {
      if (isDemoMode || !sessionUid) {
        throw new Error(
          'Inicia sesión con tu cuenta verificada para usar la estimación nutricional con Gemini IA.'
        );
      }
      return athleteRepo.estimateFoodWithAi(name);
    },
    [isDemoMode, sessionUid]
  );

  // Sync active hybrid exercise catalog into runtime exerciseCatalog lookup
  useEffect(() => {
    setRuntimeExercisesCatalog(hybridExercises);
  }, [hybridExercises]);

  const refreshExercisesCatalog = useCallback(async (): Promise<HybridExerciseRecord[]> => {
    if (isDemoMode || !sessionUid) {
      const demoGlobal = buildStaticFallbackGlobalExercises();
      const demoPersonal = loadDemoPersonalExercises();
      setGlobalExercises(demoGlobal);
      setPersonalExercises(demoPersonal);
      const combined = [...demoPersonal, ...demoGlobal];
      setRuntimeExercisesCatalog(combined);
      return combined;
    }

    setExercisesCatalogLoading(true);
    try {
      const res = await athleteRepo.listHybridExercises();
      const nextGlobal =
        res.globalExercises.length > 0
          ? res.globalExercises
          : buildStaticFallbackGlobalExercises();
      setGlobalExercises(nextGlobal);
      setPersonalExercises(res.personalExercises);
      const combined = [...res.personalExercises, ...nextGlobal];
      setRuntimeExercisesCatalog(combined);
      return combined;
    } catch (err: any) {
      showToast(err?.message || 'No se pudo actualizar el catálogo de ejercicios.', 'warning');
      return hybridExercises;
    } finally {
      setExercisesCatalogLoading(false);
    }
  }, [hybridExercises, isDemoMode, sessionUid, showToast]);

  const createPersonalExercise = useCallback(
    async (input: HybridExerciseInput): Promise<HybridExerciseRecord> => {
      if (isDemoMode || !sessionUid) {
        const created: HybridExerciseRecord = {
          id: input.id || `ex_demo_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
          name: input.name.trim(),
          muscleSubgroup: input.muscleSubgroup,
          equipment: toEquipmentLabel(input.equipment),
          trackingMode: input.trackingMode || 'weight_reps',
          defaultRestSeconds: input.defaultRestSeconds ?? 90,
          technicalNotes: (input.technicalNotes || '').trim(),
          scope: 'personal',
          createdAt: new Date().toISOString(),
        };
        setPersonalExercises(prev => {
          const next = [created, ...prev.filter(ex => ex.id !== created.id)];
          try {
            localStorage.setItem(DEMO_PERSONAL_EXERCISES_KEY, JSON.stringify(next));
          } catch {}
          setRuntimeExercisesCatalog([...next, ...globalExercises]);
          return next;
        });
        showToast('Ejercicio guardado en Mis Ejercicios', 'success');
        return created;
      }

      const clientExId =
        input.id?.trim() || `ex_pers_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const cleanInput: HybridExerciseInput = { ...input, id: clientExId };
      const optimisticExercise: HybridExerciseRecord = {
        id: clientExId,
        name: input.name.trim(),
        muscleSubgroup: input.muscleSubgroup,
        equipment: toEquipmentLabel(input.equipment),
        trackingMode: input.trackingMode || 'weight_reps',
        defaultRestSeconds: input.defaultRestSeconds ?? 90,
        technicalNotes: (input.technicalNotes || '').trim(),
        scope: 'personal',
        createdAt: new Date().toISOString(),
      };

      const previousExercises = personalExercises;
      setPersonalExercises(prev => {
        const next = [optimisticExercise, ...prev.filter(ex => ex.id !== optimisticExercise.id)];
        setRuntimeExercisesCatalog([...next, ...globalExercises]);
        return next;
      });

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'personalExercises',
          entityId: clientExId,
          method: 'UPSERT',
          createdLocally: true,
          payload: cleanInput,
        });
        showToast('Ejercicio guardado localmente · Se sincronizará al volver online', 'info');
        return optimisticExercise;
      }

      try {
        const created = await athleteRepo.createPersonalExercise(cleanInput);
        setPersonalExercises(prev => {
          const next = [created, ...prev.filter(ex => ex.id !== clientExId && ex.id !== created.id)];
          setRuntimeExercisesCatalog([...next, ...globalExercises]);
          return next;
        });
        showToast('Ejercicio guardado en Mis Ejercicios', 'success');
        return created;
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'personalExercises',
            entityId: clientExId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanInput,
          });
          showToast('Ejercicio guardado localmente · Se sincronizará al volver online', 'info');
          return optimisticExercise;
        }
        setPersonalExercises(previousExercises);
        setRuntimeExercisesCatalog([...previousExercises, ...globalExercises]);
        throw err;
      }
    },
    [enqueueMutationOffline, globalExercises, isDemoMode, personalExercises, sessionUid, showToast]
  );

  const deletePersonalExercise = useCallback(
    async (exerciseId: string): Promise<void> => {
      if (isDemoMode || !sessionUid) {
        setPersonalExercises(prev => {
          const next = prev.filter(ex => ex.id !== exerciseId);
          try {
            localStorage.setItem(DEMO_PERSONAL_EXERCISES_KEY, JSON.stringify(next));
          } catch {}
          setRuntimeExercisesCatalog([...next, ...globalExercises]);
          return next;
        });
        showToast('Ejercicio eliminado de Mis Ejercicios', 'info');
        return;
      }

      const previousExercises = personalExercises;
      setPersonalExercises(prev => {
        const next = prev.filter(ex => ex.id !== exerciseId);
        setRuntimeExercisesCatalog([...next, ...globalExercises]);
        return next;
      });

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'personalExercises',
          entityId: exerciseId,
          method: 'DELETE',
          payload: { id: exerciseId },
        });
        showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }

      try {
        await athleteRepo.deletePersonalExercise(exerciseId);
        showToast('Ejercicio eliminado de Mis Ejercicios', 'info');
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'personalExercises',
            entityId: exerciseId,
            method: 'DELETE',
            payload: { id: exerciseId },
          });
          showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
          return;
        }
        setPersonalExercises(previousExercises);
        setRuntimeExercisesCatalog([...previousExercises, ...globalExercises]);
        throw err;
      }
    },
    [enqueueMutationOffline, globalExercises, isDemoMode, personalExercises, sessionUid, showToast]
  );

  // Notifications Operations
  const unreadNotificationCount = notifications.filter(n => !n.read).length;

  const markNotificationAsRead = async (id: string) => {
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.markNotificationRead(sessionUid, id, true);
      } catch (err) {
        console.warn('Error marcando notificación como leída:', err);
      }
    }
  };

  const markAllNotificationsAsRead = async () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    showToast('Todas las notificaciones marcadas como leídas');
    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.markAllNotificationsRead(sessionUid);
      } catch (err) {
        console.warn('Error marcando todas las notificaciones como leídas:', err);
      }
    }
  };

  const deleteNotification = async (id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
    showToast('Notificación descartada');
    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.deleteNotification(sessionUid, id);
      } catch (err) {
        console.warn('Error eliminando notificación:', err);
      }
    }
  };

  const updateNotificationPreferences = (prefs: Partial<NotificationPreferences>) => {
    setNotificationPreferences(prev => {
      const next = { ...prev, ...prefs };
      const scopeKey = currentUser?.id
        ? isDemoMode
          ? `vigor_notif_prefs_${currentUser.id}`
          : `vigor_notif_prefs_uid_${currentUser.id}`
        : 'vigor_notif_prefs_guest';
      localStorage.setItem(scopeKey, JSON.stringify(next));

      if (sessionUid && !isDemoMode) {
        const cleanPrefs = toCleanPreferences(athletePreferences, next, mealPartition);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          void enqueueMutationOffline(sessionUid, {
            entityType: 'preferences',
            entityId: 'settings',
            method: 'UPSERT',
            payload: cleanPrefs,
          });
        } else {
          athleteRepo.savePreferences(sessionUid, cleanPrefs).catch(err => {
            if (isOfflineOrNetworkFailure(err)) {
              void enqueueMutationOffline(sessionUid, {
                entityType: 'preferences',
                entityId: 'settings',
                method: 'UPSERT',
                payload: cleanPrefs,
              });
            } else {
              console.warn('Error guardando preferencias de notificación:', err);
            }
          });
        }
      }
      return next;
    });
    showToast('Preferencias de notificación guardadas');
  };

  const requestPushPermission = async (): Promise<boolean> => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const permission = await Notification.requestPermission();
        const granted = permission === 'granted';
        setNotificationPreferences(prev => ({
          ...prev,
          pushEnabled: granted,
          pushPermission: permission as any,
        }));
        if (granted) {
          showToast('Notificaciones en el navegador activadas');
          new Notification('Vigor Core - Alertas Activas', {
            body: 'Recibirás avisos locales de comidas y descansos en tiempo real.',
            icon: '/vite.svg',
          });
        } else {
          showToast('Permiso de notificaciones denegado en el navegador', 'warning');
        }
        return granted;
      } catch {
        showToast('Error al solicitar permiso de notificaciones', 'warning');
        return false;
      }
    }
    showToast('Tu navegador no soporta Notification API web', 'info');
    return false;
  };

  const sendPushAlert = async (title: string, message: string, category: AppNotification['category']) => {
    const tempId = `notif-${Date.now()}`;
    const newNotif: AppNotification = {
      id: tempId,
      title,
      message,
      timestamp: 'Ahora mismo',
      category,
      read: false,
      severity: 'info',
    };
    setNotifications(prev => [newNotif, ...prev]);

    if (sessionUid && !isDemoMode) {
      try {
        const saved = await athleteRepo.createNotification(sessionUid, {
          title,
          message,
          category,
          severity: 'info',
          actionView: toCleanActionView(newNotif.actionPath),
        });
        const mapped = fromCleanNotification(saved);
        setNotifications(prev => prev.map(n => (n.id === tempId ? mapped : n)));
      } catch (err) {
        console.warn('Error guardando notificación remota:', err);
      }
    }

    if (
      notificationPreferences.pushEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, {
          body: message,
          icon: '/vite.svg',
        });
      } catch {}
    }

    showToast(title, 'info');
  };

  // Biometrics calculation logic & Neon DB Persist
  const updateBiometrics = async (
    updates: Partial<BiometricConfig>,
    options?: { silent?: boolean; recordHistory?: boolean; logDate?: string; logNotes?: string }
  ): Promise<{ success: boolean; error?: string }> => {
    const prevWeightKg = biometrics.weightKg;
    const merged = { ...biometrics, ...updates };
    const sexOffset = merged.sex === 'female' ? -161 : 5;
    const bmr = Math.round(10 * merged.weightKg + 6.25 * merged.heightCm - 5 * merged.age + sexOffset);
    const tdee = Math.round(bmr * merged.palFactor);
    const targetCalories = Math.max(800, Math.round(updates.targetCalories ?? tdee + merged.targetDeltaKcal));
    const targetProteinG = Math.max(0, Math.round(updates.targetProteinG ?? merged.weightKg * merged.proteinPerKg));
    const targetFatG = Math.max(0, Math.round(updates.targetFatG ?? merged.weightKg * merged.fatPerKg));
    const targetCarbsG = Math.max(
      0,
      Math.round(updates.targetCarbsG ?? (targetCalories - targetProteinG * 4 - targetFatG * 9) / 4)
    );

    const calculated: BiometricConfig = {
      ...merged,
      bmr,
      tdee,
      targetCalories,
      targetProteinG,
      targetFatG,
      targetCarbsG,
    };

    const weightChanged =
      !Number.isFinite(prevWeightKg) || Math.abs(prevWeightKg - calculated.weightKg) >= 0.05;
    const shouldRecordLog = Boolean(options?.recordHistory || weightChanged);

    setBiometrics(calculated);
    setHasBiometricsConfigured(true);
    if (!options?.silent) {
      showToast(shouldRecordLog ? 'Biometría actualizada y peso registrado' : 'Parámetros recalculados');
    }

    if (sessionUid && !isDemoMode) {
      const cleanBiometricsPayload = toCleanBiometrics(calculated);
      const saveOptions = {
        recordHistory: options?.recordHistory,
        logDate: options?.logDate,
        logNotes: options?.logNotes,
      };
      const appendLocalLogIfNeeded = () => {
        if (!shouldRecordLog) return;
        const nowIso = new Date().toISOString();
        const logDate =
          options?.logDate && /^\d{4}-\d{2}-\d{2}$/.test(options.logDate)
            ? options.logDate
            : getTodayLocalDateString();
        const newEntry: BiometricLogEntry = {
          id: `biolog_${Date.now()}`,
          date: logDate,
          recordedAt: nowIso,
          weightKg: Math.round(calculated.weightKg * 10) / 10,
          ...(typeof calculated.bodyFatPct === 'number'
            ? { bodyFatPct: Math.round(calculated.bodyFatPct * 10) / 10 }
            : {}),
          heightCm: Math.round(calculated.heightCm),
          ...(options?.logNotes?.trim() ? { notes: options.logNotes.trim() } : {}),
        };
        setBiometricLogs(prev => [newEntry, ...prev]);
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        appendLocalLogIfNeeded();
        await enqueueMutationOffline(sessionUid, {
          entityType: 'biometrics',
          entityId: 'current',
          method: 'UPSERT',
          payload: { biometrics: cleanBiometricsPayload, options: saveOptions },
        });
        if (!options?.silent) {
          showToast('Biometría guardada localmente · Se sincronizará al volver online', 'info');
        }
        return { success: true };
      }

      try {
        await athleteRepo.saveBiometrics(sessionUid, cleanBiometricsPayload, saveOptions);
        if (shouldRecordLog) {
          const logsRes = await athleteRepo.listBiometricLogs(sessionUid, { limit: 100 });
          const mappedLogs = logsRes.items
            .map(fromCleanBiometricLog)
            .sort((a, b) => (b.date !== a.date ? b.date.localeCompare(a.date) : b.recordedAt.localeCompare(a.recordedAt)));
          setBiometricLogs(mappedLogs);
        }
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          appendLocalLogIfNeeded();
          await enqueueMutationOffline(sessionUid, {
            entityType: 'biometrics',
            entityId: 'current',
            method: 'UPSERT',
            payload: { biometrics: cleanBiometricsPayload, options: saveOptions },
          });
          if (!options?.silent) {
            showToast('Biometría guardada localmente · Se sincronizará al volver online', 'info');
          }
          return { success: true };
        }
        console.warn('Error guardando biometría:', err);
        return { success: false, error: err?.message || 'No se pudo guardar la configuración calórica.' };
      }
    } else if (shouldRecordLog) {
      const nowIso = new Date().toISOString();
      const logDate =
        options?.logDate && /^\d{4}-\d{2}-\d{2}$/.test(options.logDate)
          ? options.logDate
          : getTodayLocalDateString();
      const newEntry: BiometricLogEntry = {
        id: `biolog_${Date.now()}`,
        date: logDate,
        recordedAt: nowIso,
        weightKg: Math.round(calculated.weightKg * 10) / 10,
        ...(typeof calculated.bodyFatPct === 'number'
          ? { bodyFatPct: Math.round(calculated.bodyFatPct * 10) / 10 }
          : {}),
        heightCm: Math.round(calculated.heightCm),
        ...(options?.logNotes?.trim() ? { notes: options.logNotes.trim() } : {}),
      };
      setBiometricLogs(prev => [newEntry, ...prev]);
    }
    return { success: true };
  };

  const recordBiometricLog = async (input: {
    date?: string;
    weightKg: number;
    bodyFatPct?: number;
    heightCm?: number;
    notes?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    const safeDate =
      input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date)
        ? input.date
        : getTodayLocalDateString();
    const cleanWeight = Math.round(Number(input.weightKg) * 10) / 10;
    const cleanBodyFat =
      typeof input.bodyFatPct === 'number' && Number.isFinite(input.bodyFatPct)
        ? Math.round(input.bodyFatPct * 10) / 10
        : undefined;
    const cleanHeight =
      typeof input.heightCm === 'number' && Number.isFinite(input.heightCm)
        ? Math.round(input.heightCm)
        : undefined;
    const cleanNotes = input.notes?.trim() ? input.notes.trim().slice(0, 500) : undefined;
    const clientLogId = `biolog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const localEntry: BiometricLogEntry = {
      id: clientLogId,
      date: safeDate,
      recordedAt: new Date().toISOString(),
      weightKg: cleanWeight,
      ...(cleanBodyFat !== undefined ? { bodyFatPct: cleanBodyFat } : {}),
      ...(cleanHeight !== undefined ? { heightCm: cleanHeight } : {}),
      ...(cleanNotes ? { notes: cleanNotes } : {}),
    };

    if (sessionUid && !isDemoMode) {
      const apiInput = {
        id: clientLogId,
        date: safeDate,
        weightKg: cleanWeight,
        ...(cleanBodyFat !== undefined ? { bodyFatPct: cleanBodyFat } : {}),
        ...(cleanHeight !== undefined ? { heightCm: cleanHeight } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
      };
      setBiometricLogs(prev =>
        [localEntry, ...prev].sort((a, b) =>
          b.date !== a.date ? b.date.localeCompare(a.date) : b.recordedAt.localeCompare(a.recordedAt)
        )
      );

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'biometricLogs',
          entityId: clientLogId,
          method: 'UPSERT',
          createdLocally: true,
          payload: apiInput,
        });
        showToast('Pesaje guardado localmente · Se sincronizará al volver online', 'info');
        return { success: true };
      }

      try {
        const created = await athleteRepo.addBiometricLog(sessionUid, apiInput);
        const mapped = fromCleanBiometricLog(created);
        setBiometricLogs(prev =>
          [mapped, ...prev.filter(entry => entry.id !== clientLogId && entry.id !== mapped.id)].sort(
            (a, b) =>
              b.date !== a.date ? b.date.localeCompare(a.date) : b.recordedAt.localeCompare(a.recordedAt)
          )
        );
        return { success: true };
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'biometricLogs',
            entityId: clientLogId,
            method: 'UPSERT',
            createdLocally: true,
            payload: apiInput,
          });
          showToast('Pesaje guardado localmente · Se sincronizará al volver online', 'info');
          return { success: true };
        }
        setBiometricLogs(prev => prev.filter(entry => entry.id !== clientLogId));
        return { success: false, error: err?.message || 'No se pudo registrar el pesaje histórico.' };
      }
    }

    setBiometricLogs(prev =>
      [localEntry, ...prev].sort((a, b) =>
        b.date !== a.date ? b.date.localeCompare(a.date) : b.recordedAt.localeCompare(a.recordedAt)
      )
    );
    return { success: true };
  };

  const resetBiometricsToExcel = async () => {
    setBiometrics(defaultBiometrics);
    showToast('Parámetros restablecidos al libro maestro');
    if (sessionUid && !isDemoMode) {
      const cleanPayload = toCleanBiometrics(defaultBiometrics);
      try {
        await athleteRepo.saveBiometrics(sessionUid, cleanPayload);
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'biometrics',
            entityId: 'current',
            method: 'UPSERT',
            payload: { biometrics: cleanPayload },
          });
        } else {
          console.warn('Error restableciendo biometría:', err);
        }
      }
    }
  };

  const revertToPreviousBiometrics = async (): Promise<boolean> => {
    const prev = biometrics.lastAppliedPeriodization?.previousTargets;
    if (!prev) {
      showToast('No existen metas nutricionales anteriores para revertir', 'warning');
      return false;
    }
    const reverted: BiometricConfig = {
      ...biometrics,
      targetCalories: prev.targetCalories,
      targetProteinG: prev.targetProteinG,
      targetCarbsG: prev.targetCarbsG,
      targetFatG: prev.targetFatG,
      proteinPerKg: prev.proteinPerKg,
      fatPerKg: prev.fatPerKg,
      targetDeltaKcal: prev.targetDeltaKcal,
      lastAppliedPeriodization: undefined,
    };
    setBiometrics(reverted);
    showToast('¡Metas nutricionales revertidas a la configuración anterior con éxito!', 'success');

    if (sessionUid && !isDemoMode) {
      const cleanPayload = toCleanBiometrics(reverted);
      try {
        await athleteRepo.saveBiometrics(sessionUid, cleanPayload);
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'biometrics',
            entityId: 'current',
            method: 'UPSERT',
            payload: { biometrics: cleanPayload },
          });
        } else {
          console.warn('Error revirtiendo biometría:', err);
        }
      }
    }
    return true;
  };

  const updateMealPartition = (updates: Partial<MealMomentPartition>) => {
    setMealPartition(prev => {
      const next = { ...prev, ...updates };
      const scopeKey = currentUser?.id
        ? isDemoMode
          ? `vigor_meal_partition_${currentUser.id}`
          : `vigor_meal_partition_uid_${currentUser.id}`
        : 'vigor_meal_partition_guest';
      localStorage.setItem(scopeKey, JSON.stringify(next));

      if (sessionUid && !isDemoMode) {
        const cleanPrefs = toCleanPreferences(athletePreferences, notificationPreferences, next);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          void enqueueMutationOffline(sessionUid, {
            entityType: 'preferences',
            entityId: 'settings',
            method: 'UPSERT',
            payload: cleanPrefs,
          });
        } else {
          athleteRepo.savePreferences(sessionUid, cleanPrefs).catch(err => {
            if (isOfflineOrNetworkFailure(err)) {
              void enqueueMutationOffline(sessionUid, {
                entityType: 'preferences',
                entityId: 'settings',
                method: 'UPSERT',
                payload: cleanPrefs,
              });
            } else {
              console.warn('Error guardando distribución de momentos:', err);
            }
          });
        }
      }
      return next;
    });
    showToast('Distribución de momentos actualizada');
  };

  // Athlete Profile & Onboarding Operations
  const updateAthleteProfile = async (
    updates: Partial<UserProfile>,
    options?: { silent?: boolean }
  ): Promise<{ success: boolean; error?: string }> => {
    const uid = sessionUid || currentUser?.id;
    if (!uid || !currentUser) return { success: false, error: 'No hay usuario autenticado.' };

    const merged: UserProfile = { ...currentUser, ...updates };
    setCurrentUser(merged);

    if (sessionUid && !isDemoMode) {
      const patch = buildProfileSelfPatch(updates);
      if (Object.keys(patch).length > 0) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'userProfile',
            entityId: sessionUid,
            method: 'UPSERT',
            payload: patch,
          });
          if (!options?.silent) {
            showToast('Perfil guardado localmente · Se sincronizará al volver online', 'info');
          }
          return { success: true };
        }
        try {
          const updatedModel = await athleteRepo.updateOwnProfile(uid, patch);
          setCurrentUser(fromCleanProfile(updatedModel));
        } catch (err: any) {
          if (isOfflineOrNetworkFailure(err)) {
            await enqueueMutationOffline(sessionUid, {
              entityType: 'userProfile',
              entityId: sessionUid,
              method: 'UPSERT',
              payload: patch,
            });
            if (!options?.silent) {
              showToast('Perfil guardado localmente · Se sincronizará al volver online', 'info');
            }
            return { success: true };
          }
          return { success: false, error: err?.message || 'Error al actualizar perfil.' };
        }
      }
      if (!options?.silent) {
        showToast('Perfil actualizado correctamente', 'success');
      }
      return { success: true };
    } else {
      localStorage.setItem('vigor_demo_user', JSON.stringify(merged));
      if (!options?.silent) {
        showToast('Perfil actualizado en modo demostración', 'success');
      }
      return { success: true };
    }
  };

  const updateAthletePreferences = async (
    updates: Partial<AthletePreferences>,
    options?: { silent?: boolean }
  ): Promise<{ success: boolean; error?: string }> => {
    const uid = sessionUid || currentUser?.id;
    if (!uid) return { success: false, error: 'No hay usuario autenticado.' };

    const merged: AthletePreferences = {
      ...athletePreferences,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    setAthletePreferences(merged);

    const scopeKey = isDemoMode ? `vigor_athlete_prefs_${uid}` : `vigor_athlete_prefs_uid_${uid}`;
    localStorage.setItem(scopeKey, JSON.stringify(merged));

    if (sessionUid && !isDemoMode) {
      const cleanPrefs = toCleanPreferences(merged, notificationPreferences, mealPartition);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'preferences',
          entityId: 'settings',
          method: 'UPSERT',
          payload: cleanPrefs,
        });
        if (!options?.silent) {
          showToast('Preferencias guardadas localmente · Se sincronizarán al volver online', 'info');
        }
        return { success: true };
      }

      try {
        await athleteRepo.savePreferences(uid, cleanPrefs);
        if (!options?.silent) {
          showToast('Preferencias guardadas correctamente', 'success');
        }
        return { success: true };
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'preferences',
            entityId: 'settings',
            method: 'UPSERT',
            payload: cleanPrefs,
          });
          if (!options?.silent) {
            showToast('Preferencias guardadas localmente · Se sincronizarán al volver online', 'info');
          }
          return { success: true };
        }
        return { success: false, error: err?.message || 'Error guardando preferencias.' };
      }
    } else {
      if (!options?.silent) {
        showToast('Preferencias guardadas en modo demo', 'success');
      }
      return { success: true };
    }
  };

  const saveOnboardingStep = async (
    step: number,
    partialData?: {
      profile?: Partial<UserProfile>;
      preferences?: Partial<AthletePreferences>;
      biometrics?: Partial<BiometricConfig>;
    }
  ) => {
    const uid = sessionUid || currentUser?.id;
    if (!uid) return;

    let nextPrefs = athletePreferences;
    if (partialData?.preferences) {
      nextPrefs = {
        ...athletePreferences,
        ...partialData.preferences,
        onboardingStep: step,
      };
      setAthletePreferences(nextPrefs);
    }
    if (partialData?.profile && currentUser) {
      setCurrentUser(prev =>
        prev
          ? {
              ...prev,
              ...partialData.profile,
              onboardingStep: step,
            }
          : null
      );
    }
    if (partialData?.biometrics) {
      setBiometrics(prev => ({
        ...prev,
        ...partialData.biometrics,
      }));
    }

    if (sessionUid && !isDemoMode) {
      try {
        const profilePatch = buildProfileSelfPatch({
          ...(partialData?.profile || {}),
          onboardingStep: step,
        });
        if (Object.keys(profilePatch).length > 0) {
          await athleteRepo.updateOwnProfile(uid, profilePatch);
        }
        await athleteRepo.savePreferences(
          uid,
          toCleanPreferences(nextPrefs, notificationPreferences, mealPartition)
        );
      } catch (e) {
        console.warn('Partial onboarding step save notice:', e);
      }
    }
  };

  const completeOnboarding = async (data: {
    profile: Partial<UserProfile>;
    biometrics: Partial<BiometricConfig>;
    preferences: Partial<AthletePreferences>;
  }): Promise<{ success: boolean; error?: string }> => {
    try {
      const uid = sessionUid || currentUser?.id;
      if (!uid) {
        return { success: false, error: 'No hay usuario autenticado' };
      }

      const mergedBio = { ...biometrics, ...data.biometrics };
      const bmr = Math.round(10 * mergedBio.weightKg + 6.25 * mergedBio.heightCm - 5 * mergedBio.age + 5);
      const tdee = Math.round(bmr * mergedBio.palFactor);
      const targetCalories = tdee + mergedBio.targetDeltaKcal;
      const targetProteinG = Math.round(mergedBio.weightKg * mergedBio.proteinPerKg);
      const targetFatG = Math.round(mergedBio.weightKg * mergedBio.fatPerKg);
      const targetCarbsG = Math.max(0, Math.round((targetCalories - targetProteinG * 4 - targetFatG * 9) / 4));

      const updatedBio: BiometricConfig = {
        ...mergedBio,
        bmr,
        tdee,
        targetCalories,
        targetProteinG,
        targetFatG,
        targetCarbsG,
      };

      const updatedAthletePrefs: AthletePreferences = {
        ...athletePreferences,
        ...data.preferences,
        onboardingCompleted: true,
        onboardingStep: 6,
        updatedAt: new Date().toISOString(),
      };

      let updatedProfile: UserProfile = {
        ...(currentUser || defaultUser),
        ...data.profile,
        id: uid,
        onboardingCompleted: true,
        onboardingStep: 6,
      };

      if (sessionUid && !isDemoMode) {
        const result = await athleteRepo.completeOnboarding(uid, {
          displayName: (updatedProfile.name || 'Atleta Vigor').trim(),
          goal: (data.profile.goal || updatedAthletePrefs.trainingGoal || 'ganancia_muscular') as UserAccountModel['goal'],
          biometrics: toCleanBiometrics(updatedBio),
          preferences: toCleanPreferences(updatedAthletePrefs, notificationPreferences, mealPartition),
        });
        updatedProfile = {
          ...fromCleanProfile(result.profile),
          onboardingCompleted: true,
          onboardingStep: 6,
        };
      }

      setBiometrics(updatedBio);
      setAthletePreferences(updatedAthletePrefs);
      setCurrentUser(updatedProfile);
      setHasBiometricsConfigured(true);

      const scopeKey = isDemoMode ? `vigor_athlete_prefs_${uid}` : `vigor_athlete_prefs_uid_${uid}`;
      localStorage.setItem(scopeKey, JSON.stringify(updatedAthletePrefs));
      if (isDemoMode) {
        localStorage.setItem('vigor_demo_user', JSON.stringify(updatedProfile));
      } else {
        localStorage.setItem('vigor_auth_user', JSON.stringify(updatedProfile));
      }

      showToast('¡Configuración completada con éxito! Bienvenido a VigorCore.', 'success');
      navigate('dashboard-nutricional');
      return { success: true };
    } catch (err: any) {
      console.error('Error completing onboarding:', err);
      return {
        success: false,
        error: err?.message || 'Error al persistir la configuración en el servidor',
      };
    }
  };

  // Groceries CRUD
  const toggleGroceryStatus = async (id: string) => {
    const item = groceries.find(g => g.id === id);
    if (!item) return;
    const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
    const patchPayload = {
      status: (nextStatus === 'completed' ? 'bought' : 'pending') as GroceryItemRecord['status'],
    };

    setGroceries(prev => prev.map(g => (g.id === id ? { ...g, status: nextStatus } : g)));

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: id,
          method: 'UPSERT',
          payload: { mode: 'patch', patch: patchPayload },
        });
        return;
      }
      try {
        await athleteRepo.toggleGroceryStatus(sessionUid, id, patchPayload);
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: id,
            method: 'UPSERT',
            payload: { mode: 'patch', patch: patchPayload },
          });
        } else {
          console.warn('Error actualizando estado de compra:', err);
        }
      }
    }
  };

  const addGrocery = async (itemData: Omit<GroceryItem, 'id' | 'status'>) => {
    const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: GroceryItem = {
      ...itemData,
      id,
      status: 'pending',
      origin: itemData.origin ?? 'manual',
    };
    setGroceries(prev => [newItem, ...prev]);

    if (sessionUid && !isDemoMode) {
      const cleanRecord = toCleanGrocery(newItem);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: id,
          method: 'UPSERT',
          createdLocally: true,
          payload: { mode: 'create', item: cleanRecord },
        });
        showToast(`"${newItem.name}" guardado localmente · Se sincronizará al volver online`, 'info');
        return;
      }
      try {
        const saved = await athleteRepo.addManualGrocery(sessionUid, cleanRecord);
        if (saved.id && saved.id !== id) {
          const mapped = fromCleanGrocery(saved);
          setGroceries(prev => prev.map(g => (g.id === id ? mapped : g)));
        }
        showToast(`"${newItem.name}" añadido a la lista`);
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: id,
            method: 'UPSERT',
            createdLocally: true,
            payload: { mode: 'create', item: cleanRecord },
          });
          showToast(`"${newItem.name}" guardado localmente · Se sincronizará al volver online`, 'info');
        } else {
          console.warn('Error añadiendo insumo remoto:', err);
        }
      }
      return;
    }

    showToast(`"${newItem.name}" añadido a la lista`);
  };

  const editGrocery = async (
    id: string,
    name: string,
    quantity: number,
    unit: string,
    department?: GroceryDepartment,
    notes?: string
  ) => {
    setGroceries(prev =>
      prev.map(item => {
        if (item.id !== id) return item;
        return {
          ...item,
          name,
          quantity,
          unit,
          department: department || item.department,
          notes: notes !== undefined ? notes : item.notes,
          isCustomized: true,
        };
      })
    );

    if (sessionUid && !isDemoMode) {
      const patchPayload = {
        name,
        quantity,
        unit,
        isCustomized: true,
        ...(department ? { department } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: id,
          method: 'UPSERT',
          payload: { mode: 'patch', patch: patchPayload },
        });
        showToast('Insumo guardado localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        await athleteRepo.toggleGroceryStatus(sessionUid, id, patchPayload);
        showToast('Insumo personalizado y guardado');
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: id,
            method: 'UPSERT',
            payload: { mode: 'patch', patch: patchPayload },
          });
          showToast('Insumo guardado localmente · Se sincronizará al volver online', 'info');
        } else {
          console.warn('Error editando insumo remoto:', err);
        }
      }
      return;
    }

    showToast('Insumo personalizado y guardado');
  };

  const resetGroceryToPlan = async (id: string) => {
    const item = groceries.find(g => g.id === id);
    if (!item || item.calculatedQuantity === undefined) return;

    const revertedQuantity = item.calculatedQuantity;
    setGroceries(prev =>
      prev.map(g => (g.id === id ? { ...g, quantity: revertedQuantity, isCustomized: false } : g))
    );
    showToast(`Cantidad de "${item.name}" restablecida al cálculo del menú (${revertedQuantity} ${item.unit})`);

    if (sessionUid && !isDemoMode) {
      const patchPayload = {
        quantity: revertedQuantity,
        isCustomized: false,
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: id,
          method: 'UPSERT',
          payload: { mode: 'patch', patch: patchPayload },
        });
        return;
      }
      try {
        await athleteRepo.toggleGroceryStatus(sessionUid, id, patchPayload);
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: id,
            method: 'UPSERT',
            payload: { mode: 'patch', patch: patchPayload },
          });
        } else {
          console.warn('Error restableciendo insumo remoto:', err);
        }
      }
    }
  };

  const deleteGrocery = async (id: string) => {
    setGroceries(prev => prev.filter(item => item.id !== id));

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: id,
          method: 'DELETE',
          payload: { mode: 'delete_one' },
        });
        showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        await athleteRepo.deleteGrocery(sessionUid, id);
        showToast('Insumo eliminado de la lista');
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: id,
            method: 'DELETE',
            payload: { mode: 'delete_one' },
          });
          showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        } else {
          console.warn('Error eliminando insumo remoto:', err);
        }
      }
      return;
    }

    showToast('Insumo eliminado de la lista');
  };

  const clearCompletedGroceries = async () => {
    setGroceries(prev => prev.filter(item => item.status !== 'completed'));

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: '__completed__',
          method: 'DELETE',
          payload: { mode: 'clear_completed' },
        });
        showToast('Limpieza guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        await athleteRepo.clearCompletedGroceries(sessionUid);
        showToast('Insumos completados eliminados');
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: '__completed__',
            method: 'DELETE',
            payload: { mode: 'clear_completed' },
          });
          showToast('Limpieza guardada localmente · Se sincronizará al volver online', 'info');
        } else {
          console.warn('Error limpiando compras completadas:', err);
        }
      }
      return;
    }

    showToast('Insumos completados eliminados');
  };

  const regenerateFromMenu = async () => {
    await syncMealPlanToGroceries(currentMealPlan);
  };

  // Persist demo meal logs & daily logs cleanly in localStorage
  useEffect(() => {
    if (!isDemoMode || !currentUser?.id) return;
    try {
      localStorage.setItem(`vigor_meal_logs_${currentUser.id}`, JSON.stringify(mealLogs));
    } catch {}
  }, [isDemoMode, currentUser?.id, mealLogs]);

  useEffect(() => {
    if (!isDemoMode || !currentUser?.id) return;
    try {
      localStorage.setItem(`vigor_daily_logs_${currentUser.id}`, JSON.stringify(dailyLogsByDate));
    } catch {}
  }, [isDemoMode, currentUser?.id, dailyLogsByDate]);

  useEffect(() => {
    if (!isDemoMode || !currentUser?.id) return;
    try {
      localStorage.setItem(`vigor_biometric_logs_${currentUser.id}`, JSON.stringify(biometricLogs));
    } catch {}
  }, [isDemoMode, currentUser?.id, biometricLogs]);

  // Meal Logs CRUD
  const addMealLog = async (itemData: Omit<MealLogItem, 'id'>): Promise<MealLogItem | null> => {
    const tempId = `meal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newLog: MealLogItem = {
      ...itemData,
      id: tempId,
    };
    setMealLogs(prev => [newLog, ...prev]);

    if (sessionUid && !isDemoMode) {
      const cleanPayload = toCleanMealLog(newLog);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mealLogs',
          entityId: tempId,
          method: 'UPSERT',
          createdLocally: true,
          payload: cleanPayload,
        });
        showToast('Comida guardada localmente · Se sincronizará al volver online', 'info');
        return newLog;
      }

      try {
        const saved = await athleteRepo.logMeal(sessionUid, cleanPayload);
        const mapped = fromCleanMealLog(saved);
        setMealLogs(prev => prev.map(m => (m.id === tempId ? mapped : m)));
        showToast('¡Comida registrada y guardada en tu historial!');
        sendPushAlert(
          'Comida registrada exitosamente',
          `${mapped.title} (${mapped.calories} kcal) añadida al Registro Diario.`,
          'nutricion'
        );
        return mapped;
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'mealLogs',
            entityId: tempId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanPayload,
          });
          showToast('Comida guardada localmente · Se sincronizará al volver online', 'info');
          return newLog;
        }
        console.warn('Error guardando comida en Neon DB:', err);
        setMealLogs(prev => prev.filter(m => m.id !== tempId));
        showToast(err?.message || 'No se pudo guardar la comida en el servidor.', 'warning');
        return null;
      }
    }

    showToast('¡Comida registrada exitosamente!');
    sendPushAlert(
      'Comida registrada exitosamente',
      `${newLog.title} (${newLog.calories} kcal) añadida al Registro Diario.`,
      'nutricion'
    );
    return newLog;
  };

  const updateMealLog = async (
    id: string,
    updates: Partial<Omit<MealLogItem, 'id'>>
  ): Promise<boolean> => {
    const existing = mealLogs.find(m => m.id === id);
    if (!existing) return false;
    const updatedItem: MealLogItem = {
      ...existing,
      ...updates,
      id,
    };

    setMealLogs(prev => prev.map(m => (m.id === id ? updatedItem : m)));

    if (sessionUid && !isDemoMode) {
      const cleanPayload = toCleanMealLog(updatedItem);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mealLogs',
          entityId: id,
          method: 'UPSERT',
          payload: cleanPayload,
        });
        showToast('Comida actualizada localmente · Se sincronizará al volver online', 'info');
        return true;
      }

      try {
        const saved = await athleteRepo.updateMeal(sessionUid, id, cleanPayload);
        const mapped = fromCleanMealLog(saved);
        setMealLogs(prev => prev.map(m => (m.id === id ? mapped : m)));
        showToast('Registro actualizado en Neon DB');
        return true;
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'mealLogs',
            entityId: id,
            method: 'UPSERT',
            payload: cleanPayload,
          });
          showToast('Comida actualizada localmente · Se sincronizará al volver online', 'info');
          return true;
        }
        console.warn('Error actualizando comida en Neon DB:', err);
        setMealLogs(prev => prev.map(m => (m.id === id ? existing : m)));
        showToast(err?.message || 'No se pudo actualizar el registro en el servidor.', 'warning');
        return false;
      }
    }

    showToast('Registro actualizado');
    return true;
  };

  const deleteMealLog = async (id: string): Promise<boolean> => {
    const existing = mealLogs.find(item => item.id === id);
    setMealLogs(prev => prev.filter(item => item.id !== id));

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mealLogs',
          entityId: id,
          method: 'DELETE',
          payload: { id },
        });
        showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        return true;
      }

      try {
        await athleteRepo.deleteMeal(sessionUid, id);
        showToast('Registro de comida eliminado');
        return true;
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'mealLogs',
            entityId: id,
            method: 'DELETE',
            payload: { id },
          });
          showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
          return true;
        }
        console.warn('Error eliminando comida en Neon DB:', err);
        if (existing) {
          setMealLogs(prev => [existing, ...prev]);
        }
        showToast(err?.message || 'No se pudo eliminar el registro del servidor.', 'warning');
        return false;
      }
    }

    showToast('Registro de comida eliminado');
    return true;
  };

  const duplicateMealLog = async (id: string, targetDate?: string): Promise<MealLogItem | null> => {
    const item = mealLogs.find(m => m.id === id);
    if (!item) return null;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const dayStr = targetDate || selectedDate || getTodayLocalDateString();
    const dateTime = `${dayStr}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const created = await addMealLog({
      dateTime,
      moment: item.moment,
      title: `${item.title} (Copia)`,
      description: item.description,
      portion: item.portion,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fats: item.fats,
      source: 'Manual',
      verified: item.verified,
      foodId: item.foodId,
      foodFdcId: item.foodFdcId,
      grams: item.grams,
      fiber: item.fiber,
    });
    return created;
  };

  const copyMealsFromPreviousDay = async (
    targetDate: string,
    momentFilter?: MealMoment
  ): Promise<number> => {
    const prevDate = shiftDate(targetDate, -1);
    const filteredSource = momentFilter
      ? mealLogs.filter(m => m.moment === momentFilter)
      : mealLogs;
    const clonedTemplates = cloneDayEntries(filteredSource, prevDate, targetDate, ({ index }) =>
      `meal_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`
    );
    if (clonedTemplates.length === 0) {
      showToast(
        momentFilter
          ? `No hay comidas en ${momentFilter} el día anterior (${prevDate}).`
          : `No hay comidas registradas el día anterior (${prevDate}).`,
        'info'
      );
      return 0;
    }

    const existingTodayConsumedKeys = new Set(
      mealLogs
        .filter(
          m =>
            getLocalDateString(m.dateTime) === targetDate &&
            (!m.recurrence || m.recurrence.type === 'once') &&
            m.status !== 'planned'
        )
        .map(m => `${m.moment}::${m.title.trim().toLowerCase()}`)
    );

    const safeClones = clonedTemplates.filter(
      item => !existingTodayConsumedKeys.has(`${item.moment}::${item.title.trim().toLowerCase()}`)
    );
    if (safeClones.length === 0) {
      showToast('Esas comidas ya están marcadas como comidas hoy.', 'info');
      return 0;
    }

    const copiedItems: MealLogItem[] = [];
    let queuedOfflineCount = 0;

    for (const clone of safeClones) {
      const tempId = clone.id;
      const payload: Omit<MealLogItem, 'id'> = {
        dateTime: clone.dateTime || `${targetDate}T12:00`,
        moment: clone.moment,
        title: clone.title,
        description: clone.description,
        portion: clone.portion,
        calories: clone.calories,
        protein: clone.protein,
        carbs: clone.carbs,
        fats: clone.fats,
        source: clone.source,
        verified: clone.verified,
        foodId: clone.foodId,
        foodFdcId: clone.foodFdcId,
        grams: clone.grams,
        fiber: clone.fiber,
        recurrence: { type: 'once', date: targetDate },
        status: 'planned',
      };

      if (sessionUid && !isDemoMode) {
        const cleanPayload = toCleanMealLog({ ...payload, id: tempId });
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'mealLogs',
            entityId: tempId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanPayload,
          });
          copiedItems.push({ ...payload, id: tempId });
          queuedOfflineCount += 1;
          continue;
        }
        try {
          const saved = await athleteRepo.logMeal(sessionUid, cleanPayload);
          copiedItems.push(fromCleanMealLog(saved));
        } catch (err: any) {
          if (isOfflineOrNetworkFailure(err)) {
            await enqueueMutationOffline(sessionUid, {
              entityType: 'mealLogs',
              entityId: tempId,
              method: 'UPSERT',
              createdLocally: true,
              payload: cleanPayload,
            });
            copiedItems.push({ ...payload, id: tempId });
            queuedOfflineCount += 1;
          } else {
            console.warn('Error copiando comida del día anterior:', err);
            showToast(err?.message || 'Ocurrió un error al copiar algunas comidas.', 'warning');
            break;
          }
        }
      } else {
        copiedItems.push({
          ...payload,
          id: tempId,
        });
      }
    }

    if (copiedItems.length > 0) {
      setMealLogs(prev => [...copiedItems, ...prev]);
      if (queuedOfflineCount > 0) {
        showToast(
          `${copiedItems.length} comida(s) copiada(s) como planificadas (offline).`,
          'info'
        );
      } else {
        showToast(
          `${copiedItems.length} comida(s) copiada(s) de ayer como planificadas.`,
          'success'
        );
      }
    }
    return copiedItems.length;
  };

  const cloneWeekMealsFromPrevious = async (targetWeekStart: string): Promise<number> => {
    const sourceWeekStart = shiftWeek(targetWeekStart, -1);
    const pointEntries = mealLogs.filter(m => !m.recurrence || m.recurrence.type === 'once');
    const clonedTemplates = cloneWeekEntries(
      pointEntries,
      sourceWeekStart,
      targetWeekStart,
      ({ targetDate, index }) =>
        `meal_${Date.now()}_${targetDate.replace(/-/g, '')}_${index}_${Math.random().toString(36).slice(2, 6)}`
    );

    if (clonedTemplates.length === 0) {
      showToast(`No hay comidas registradas la semana anterior (${sourceWeekStart}).`, 'info');
      return 0;
    }

    const existingConsumedKeys = new Set(
      pointEntries
        .filter(m => m.status !== 'planned')
        .map(m => `${getLocalDateString(m.dateTime)}::${m.moment}::${m.title.trim().toLowerCase()}`)
    );

    const safeClones = clonedTemplates.filter(clone => {
      const targetDate = getLocalDateString(clone.dateTime);
      return !existingConsumedKeys.has(`${targetDate}::${clone.moment}::${clone.title.trim().toLowerCase()}`);
    });

    if (safeClones.length === 0) {
      showToast('Todas las comidas de la semana anterior ya están registradas como comidas.', 'info');
      return 0;
    }

    const copiedItems: MealLogItem[] = [];
    let queuedOfflineCount = 0;

    for (const clone of safeClones) {
      const targetDate = getLocalDateString(clone.dateTime);
      const tempId = clone.id;
      const payload: Omit<MealLogItem, 'id'> = {
        dateTime: clone.dateTime,
        moment: clone.moment,
        title: clone.title,
        description: clone.description,
        portion: clone.portion,
        calories: clone.calories,
        protein: clone.protein,
        carbs: clone.carbs,
        fats: clone.fats,
        source: clone.source,
        verified: clone.verified,
        foodId: clone.foodId,
        foodFdcId: clone.foodFdcId,
        grams: clone.grams,
        fiber: clone.fiber,
        recurrence: { type: 'once', date: targetDate },
        status: 'planned',
      };

      if (sessionUid && !isDemoMode) {
        const cleanPayload = toCleanMealLog({ ...payload, id: tempId });
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'mealLogs',
            entityId: tempId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanPayload,
          });
          copiedItems.push({ ...payload, id: tempId });
          queuedOfflineCount += 1;
          continue;
        }
        try {
          const saved = await athleteRepo.logMeal(sessionUid, cleanPayload);
          copiedItems.push(fromCleanMealLog(saved));
        } catch (err: any) {
          if (isOfflineOrNetworkFailure(err)) {
            await enqueueMutationOffline(sessionUid, {
              entityType: 'mealLogs',
              entityId: tempId,
              method: 'UPSERT',
              createdLocally: true,
              payload: cleanPayload,
            });
            copiedItems.push({ ...payload, id: tempId });
            queuedOfflineCount += 1;
          } else {
            console.warn('Error clonando semana anterior:', err);
            showToast(err?.message || 'Ocurrió un error al clonar algunas comidas.', 'warning');
            break;
          }
        }
      } else {
        copiedItems.push({ ...payload, id: tempId });
      }
    }

    if (copiedItems.length > 0) {
      setMealLogs(prev => [...copiedItems, ...prev]);
      if (queuedOfflineCount > 0) {
        showToast(
          `${copiedItems.length} comida(s) clonadas de la semana anterior (offline).`,
          'info'
        );
      } else {
        showToast(
          `${copiedItems.length} comida(s) clonadas de la semana anterior como planificadas.`,
          'success'
        );
      }
    }
    return copiedItems.length;
  };

  const updateDailyLogMeta = async (
    date: string,
    patch: {
      waterLiters?: number;
      fastingDeclared?: boolean;
      dayType?: NutritionDayType;
      dayProfile?: MealDayProfile;
      notes?: string;
    }
  ): Promise<boolean> => {
    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getTodayLocalDateString();
    const previous = dailyLogsByDate[safeDate];
    const nextWater =
      patch.waterLiters !== undefined
        ? Math.max(0, Math.min(20, Math.round(patch.waterLiters * 100) / 100))
        : previous?.waterLiters ?? 0;

    const resolvedDayProfile: MealDayProfile =
      patch.dayProfile !== undefined
        ? patch.dayProfile
        : patch.dayType !== undefined
          ? nutritionDayTypeToDayProfile(patch.dayType)
          : previous?.dayProfile ?? nutritionDayTypeToDayProfile(previous?.dayType);

    const resolvedDayType: NutritionDayType =
      patch.dayType !== undefined
        ? patch.dayType
        : patch.dayProfile !== undefined
          ? dayProfileToNutritionDayType(patch.dayProfile)
          : previous?.dayType ?? dayProfileToNutritionDayType(resolvedDayProfile);

    const nextEntry: DailyLogEntry = {
      date: safeDate,
      waterLiters: nextWater,
      fastingDeclared:
        patch.fastingDeclared !== undefined
          ? patch.fastingDeclared
          : previous?.fastingDeclared ?? false,
      dayType: resolvedDayType,
      dayProfile: resolvedDayProfile,
      notes: patch.notes !== undefined ? patch.notes : previous?.notes ?? '',
      updatedAt: new Date().toISOString(),
    };

    setDailyLogsByDate(prev => ({ ...prev, [safeDate]: nextEntry }));

    if (sessionUid && !isDemoMode) {
      const cleanPayload = toCleanDailyLog(nextEntry);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'dailyLogs',
          entityId: safeDate,
          method: 'UPSERT',
          payload: cleanPayload,
        });
        return true;
      }

      try {
        const saved = await athleteRepo.saveDailyLog(sessionUid, safeDate, cleanPayload);
        const mapped = fromCleanDailyLog(saved);
        setDailyLogsByDate(prev => ({ ...prev, [safeDate]: mapped }));
        return true;
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'dailyLogs',
            entityId: safeDate,
            method: 'UPSERT',
            payload: cleanPayload,
          });
          return true;
        }
        console.warn('Error guardando registro diario en Neon DB:', err);
        setDailyLogsByDate(prev => {
          const restored = { ...prev };
          if (previous) {
            restored[safeDate] = previous;
          } else {
            delete restored[safeDate];
          }
          return restored;
        });
        showToast(err?.message || 'No se pudo guardar el registro diario en el servidor.', 'warning');
        return false;
      }
    }

    return true;
  };

  const setDayWaterLiters = async (date: string, liters: number): Promise<boolean> => {
    return updateDailyLogMeta(date, { waterLiters: liters });
  };

  const adjustWaterLiters = async (date: string, deltaLiters: number): Promise<boolean> => {
    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getTodayLocalDateString();
    const current = dailyLogsByDate[safeDate]?.waterLiters ?? 0;
    const next = Math.max(0, Math.min(20, Math.round((current + deltaLiters) * 100) / 100));
    return updateDailyLogMeta(safeDate, { waterLiters: next });
  };

  const buildDaySummary = useCallback(
    (targetDate: string) => {
      const currentDailyEntry = dailyLogsByDate[targetDate];
      const dayProfile: MealDayProfile =
        currentDailyEntry?.dayProfile ?? nutritionDayTypeToDayProfile(currentDailyEntry?.dayType);
      const pointEntries = mealLogs.filter(m => !m.recurrence || m.recurrence.type === 'once');
      const recurringRules = mealLogs.filter(m => m.recurrence && m.recurrence.type !== 'once');
      const resolved = resolveDayMeals({
        date: targetDate,
        dayProfile,
        pointEntries,
        recurringRules,
      });
      const plannedCount = resolved.entries.filter(e => e.effectiveStatus === 'planned').length;
      return {
        calories: resolved.totals.consumed.calories,
        protein: resolved.totals.consumed.protein,
        carbs: resolved.totals.consumed.carbs,
        fats: resolved.totals.consumed.fats,
        plannedCalories: resolved.totals.planned.calories,
        plannedProtein: resolved.totals.planned.protein,
        plannedCarbs: resolved.totals.planned.carbs,
        plannedFats: resolved.totals.planned.fats,
        plannedCount,
        waterLiters: currentDailyEntry?.waterLiters ?? 0,
        mealCount: resolved.entries.length,
        fastingDeclared: Boolean(currentDailyEntry?.fastingDeclared),
        dayType: currentDailyEntry?.dayType ?? dayProfileToNutritionDayType(dayProfile),
        dayProfile,
        notes: currentDailyEntry?.notes ?? '',
      };
    },
    [mealLogs, dailyLogsByDate]
  );

  const selectedDaySummary = useMemo(
    () => buildDaySummary(selectedDate),
    [buildDaySummary, selectedDate]
  );

  const todaySummary = useMemo(() => {
    const todayStr = isDemoMode ? '2024-10-24' : getTodayLocalDateString();
    if (todayStr === selectedDate) {
      return selectedDaySummary;
    }
    return buildDaySummary(todayStr);
  }, [isDemoMode, selectedDate, selectedDaySummary, buildDaySummary]);
  const selectedDateFormatted = formatSpanishDate(selectedDate);

  // Recipe Library & Weekly Meal Plans
  useEffect(() => {
    if (!isDemoMode) return;
    try {
      localStorage.setItem('vigor_recipes_demo', JSON.stringify(recipes));
    } catch {}
  }, [isDemoMode, recipes]);

  useEffect(() => {
    if (!isDemoMode) return;
    try {
      localStorage.setItem('vigor_meal_plans_demo', JSON.stringify(mealPlans));
    } catch {}
  }, [isDemoMode, mealPlans]);

  const currentMealPlan = useMemo<WeeklyMealPlan>(() => {
    if (mealPlans[activeWeekStart]) {
      return mealPlans[activeWeekStart];
    }
    const { weekEnd } = getWeekStartEnd(activeWeekStart);
    if (isDemoMode) {
      return createDefaultWeeklyPlan(
        activeWeekStart,
        weekEnd,
        currentUser?.id || 'demo_user',
        recipes
      );
    }
    return createEmptyWeeklyPlan(activeWeekStart, weekEnd, currentUser?.id || '');
  }, [mealPlans, activeWeekStart, currentUser?.id, recipes, isDemoMode]);

  const addRecipe = async (recipeData: Omit<Recipe, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> => {
    const id = `rec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();
    const newRecipe: Recipe = {
      ...recipeData,
      id,
      userId: currentUser?.id,
      isCustom: true,
      isBaseTemplate: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const previousRecipes = recipes;
    setRecipes(prev => [newRecipe, ...prev]);

    if (sessionUid && !isDemoMode) {
      try {
        const saved = await athleteRepo.saveRecipe(sessionUid, toCleanRecipe(newRecipe));
        const mapped = { ...fromCleanRecipe(saved, sessionUid), isCustom: true, isBaseTemplate: false };
        setRecipes(prev => prev.map(r => (r.id === id ? mapped : r)));
      } catch (err: any) {
        setRecipes(previousRecipes);
        showToast(err?.message || 'Error al guardar la receta en Neon DB.', 'warning');
        throw err;
      }
    }

    showToast(`Receta "${newRecipe.name}" guardada con éxito`, 'success');
    return id;
  };

  const updateRecipe = async (id: string, updates: Partial<Recipe>): Promise<void> => {
    const nowIso = new Date().toISOString();
    const targetExisting = recipes.find(r => r.id === id);
    if (!targetExisting) {
      showToast('Receta no encontrada.', 'warning');
      return;
    }

    const updatedRecipe: Recipe = {
      ...targetExisting,
      ...updates,
      id,
      updatedAt: nowIso,
    };

    const previousRecipes = recipes;
    const previousMealPlans = mealPlans;
    const nextRecipes = recipes.map(r => (r.id === id ? updatedRecipe : r));
    setRecipes(nextRecipes);

    const modifiedPlansByWeek = new Map<string, WeeklyMealPlan>();
    const nextMealPlans = { ...mealPlans };

    for (const [key, plan] of Object.entries(nextMealPlans)) {
      if (!plan?.days) continue;
      let planModified = false;
      const newDays = { ...plan.days };

      for (const [dayKey, dayPlan] of Object.entries(newDays)) {
        if (!dayPlan?.meals) continue;
        let dayModified = false;
        const newMeals = { ...dayPlan.meals };

        for (const [mKey, slot] of Object.entries(newMeals)) {
          if (!slot) continue;
          const slotItems = normalizeSlotItems(slot, nextRecipes);
          const usesUpdatedRecipe =
            slot.recipeId === id ||
            slotItems.some(it => it.kind === 'recipe' && it.recipeId === id);

          if (usesUpdatedRecipe && slotItems.length > 0) {
            const rebuilt = buildMealSlotFromItems(slotItems, nextRecipes, hybridFoods);
            if (rebuilt) {
              newMeals[mKey as MealMoment] = rebuilt;
              dayModified = true;
            }
          }
        }

        if (dayModified) {
          newDays[dayKey] = { ...dayPlan, meals: newMeals };
          planModified = true;
        }
      }

      if (planModified) {
        const updatedPlan: WeeklyMealPlan = { ...plan, days: newDays, updatedAt: nowIso };
        nextMealPlans[key] = updatedPlan;
        modifiedPlansByWeek.set(updatedPlan.weekStart, updatedPlan);
      }
    }

    if (modifiedPlansByWeek.size > 0) {
      for (const updatedPlan of modifiedPlansByWeek.values()) {
        nextMealPlans[updatedPlan.weekStart] = updatedPlan;
        nextMealPlans[updatedPlan.id] = updatedPlan;
      }
      setMealPlans(nextMealPlans);
    }

    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.saveRecipe(sessionUid, toCleanRecipe(updatedRecipe));
        for (const plan of modifiedPlansByWeek.values()) {
          await athleteRepo.saveMealPlan(sessionUid, toCleanMealPlan(plan));
        }
      } catch (err: any) {
        setRecipes(previousRecipes);
        setMealPlans(previousMealPlans);
        showToast(err?.message || 'Error al actualizar la receta en Neon DB.', 'warning');
        throw err;
      }
    }

    showToast('Receta actualizada con éxito', 'success');
  };

  const deleteRecipe = async (id: string): Promise<void> => {
    const isBase = isDemoMode && TEMPLATE_RECIPES.some(t => t.id === id);
    if (isBase) {
      showToast('Las recetas base no se eliminan; puedes clonarlas para personalizarlas.', 'info');
      return;
    }

    const previousRecipes = recipes;
    setRecipes(prev => prev.filter(r => r.id !== id));

    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.deleteRecipe(sessionUid, id);
      } catch (err: any) {
        setRecipes(previousRecipes);
        showToast(err?.message || 'No se pudo eliminar la receta en Neon DB.', 'warning');
        return;
      }
    }

    showToast('Receta eliminada de tu biblioteca');
  };

  const getOrCreateWeekPlan = useCallback(
    (date: string): WeeklyMealPlan => {
      const { weekStart, weekEnd } = getWeekStartEnd(date);
      return (
        mealPlans[weekStart] ||
        (isDemoMode
          ? createDefaultWeeklyPlan(weekStart, weekEnd, currentUser?.id || 'demo_user', recipes)
          : createEmptyWeeklyPlan(weekStart, weekEnd, currentUser?.id || ''))
      );
    },
    [mealPlans, isDemoMode, currentUser?.id, recipes]
  );

  const persistWeekPlanUpdate = async (updatedPlan: WeeklyMealPlan): Promise<void> => {
    const previousMealPlans = mealPlans;
    setMealPlans(prev => ({
      ...prev,
      [updatedPlan.weekStart]: updatedPlan,
      [updatedPlan.id]: updatedPlan,
    }));

    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.saveMealPlan(sessionUid, toCleanMealPlan(updatedPlan));
      } catch (err: any) {
        setMealPlans(previousMealPlans);
        showToast(err?.message || 'Error al guardar el plan semanal en Neon DB.', 'warning');
        throw err;
      }
    }
  };

  const addRecipeToMealSlot = async (
    date: string,
    moment: MealMoment,
    recipeId: string,
    portions: number = 1
  ): Promise<void> => {
    const recipe = recipes.find(r => r.id === recipeId);
    if (!recipe) {
      showToast('Receta no encontrada en la biblioteca', 'warning');
      return;
    }

    const { weekStart, weekEnd } = getWeekStartEnd(date);
    const planId = `plan_${weekStart.replace(/-/g, '_')}`;
    const existingPlan = getOrCreateWeekPlan(date);
    const existingDayPlan = existingPlan.days[date] || {
      date,
      dayLabel: date,
      meals: {},
    };

    const existingItems = normalizeSlotItems(existingDayPlan.meals?.[moment], recipes);
    const nextItems: MealPlanEntryItem[] = [...existingItems, createRecipePlanItem(recipe, portions)];
    const nextSlot = buildMealSlotFromItems(nextItems, recipes, hybridFoods);
    if (!nextSlot) return;

    const updatedPlan: WeeklyMealPlan = {
      ...existingPlan,
      id: planId,
      userId: currentUser?.id || 'demo_user',
      weekStart,
      weekEnd,
      updatedAt: new Date().toISOString(),
      days: {
        ...existingPlan.days,
        [date]: {
          ...existingDayPlan,
          meals: {
            ...existingDayPlan.meals,
            [moment]: nextSlot,
          },
        },
      },
    };

    await persistWeekPlanUpdate(updatedPlan);
    showToast(`"${recipe.name}" añadida a ${moment}`, 'success');
  };

  const addFoodToMealSlot = async (
    date: string,
    moment: MealMoment,
    food: FoodItem,
    grams: number
  ): Promise<void> => {
    const safeGrams = Number(grams);
    if (!Number.isFinite(safeGrams) || safeGrams <= 0) {
      showToast('Ingresa una cantidad válida en gramos', 'warning');
      return;
    }

    const { weekStart, weekEnd } = getWeekStartEnd(date);
    const planId = `plan_${weekStart.replace(/-/g, '_')}`;
    const existingPlan = getOrCreateWeekPlan(date);
    const existingDayPlan = existingPlan.days[date] || {
      date,
      dayLabel: date,
      meals: {},
    };

    const existingItems = normalizeSlotItems(existingDayPlan.meals?.[moment], recipes);
    const nextItems: MealPlanEntryItem[] = [...existingItems, createDirectFoodPlanItem(food, safeGrams)];
    const nextSlot = buildMealSlotFromItems(nextItems, recipes, hybridFoods);
    if (!nextSlot) return;

    const updatedPlan: WeeklyMealPlan = {
      ...existingPlan,
      id: planId,
      userId: currentUser?.id || 'demo_user',
      weekStart,
      weekEnd,
      updatedAt: new Date().toISOString(),
      days: {
        ...existingPlan.days,
        [date]: {
          ...existingDayPlan,
          meals: {
            ...existingDayPlan.meals,
            [moment]: nextSlot,
          },
        },
      },
    };

    await persistWeekPlanUpdate(updatedPlan);
    showToast(`"${food.name}" (${safeGrams}g) añadido a ${moment}`, 'success');
  };

  const updateMealSlotItem = async (
    date: string,
    moment: MealMoment,
    itemId: string,
    updates: { portions?: number; grams?: number }
  ): Promise<void> => {
    const { weekStart, weekEnd } = getWeekStartEnd(date);
    const planId = `plan_${weekStart.replace(/-/g, '_')}`;
    const existingPlan = getOrCreateWeekPlan(date);
    const existingDayPlan = existingPlan.days[date];
    const existingSlot = existingDayPlan?.meals?.[moment];
    if (!existingDayPlan || !existingSlot) return;

    const currentItems = normalizeSlotItems(existingSlot, recipes);
    const nextItems = currentItems.map(item => {
      if (item.id !== itemId) return item;
      if (item.kind === 'recipe' && typeof updates.portions === 'number' && updates.portions > 0) {
        return {
          ...item,
          portions: Math.round(updates.portions * 100) / 100,
        };
      }
      if (item.kind === 'food' && typeof updates.grams === 'number' && updates.grams > 0) {
        const linkedFood = hybridFoods.find(f => f.id === item.foodId);
        const nextGrams = Math.round(updates.grams * 10) / 10;
        if (linkedFood) {
          return {
            ...createDirectFoodPlanItem(linkedFood, nextGrams),
            id: item.id,
          };
        }
        const ratio = item.grams > 0 ? nextGrams / item.grams : 1;
        return {
          ...item,
          grams: nextGrams,
          calories: Math.round((item.calories || 0) * ratio),
          proteinG: Math.round((item.proteinG || 0) * ratio * 10) / 10,
          carbsG: Math.round((item.carbsG || 0) * ratio * 10) / 10,
          fatsG: Math.round((item.fatsG || 0) * ratio * 10) / 10,
        };
      }
      return item;
    });

    const nextSlot = buildMealSlotFromItems(nextItems, recipes, hybridFoods);
    const nextMeals = { ...existingDayPlan.meals };
    if (nextSlot) {
      nextMeals[moment] = nextSlot;
    } else {
      delete nextMeals[moment];
    }

    const updatedPlan: WeeklyMealPlan = {
      ...existingPlan,
      id: planId,
      userId: currentUser?.id || 'demo_user',
      weekStart,
      weekEnd,
      updatedAt: new Date().toISOString(),
      days: {
        ...existingPlan.days,
        [date]: {
          ...existingDayPlan,
          meals: nextMeals,
        },
      },
    };

    await persistWeekPlanUpdate(updatedPlan);
  };

  const removeMealSlotItem = async (
    date: string,
    moment: MealMoment,
    itemId: string
  ): Promise<void> => {
    const { weekStart, weekEnd } = getWeekStartEnd(date);
    const planId = `plan_${weekStart.replace(/-/g, '_')}`;
    const existingPlan = getOrCreateWeekPlan(date);
    const existingDayPlan = existingPlan.days[date];
    const existingSlot = existingDayPlan?.meals?.[moment];
    if (!existingDayPlan || !existingSlot) return;

    const currentItems = normalizeSlotItems(existingSlot, recipes);
    const remainingItems = currentItems.filter(it => it.id !== itemId);
    const nextSlot = buildMealSlotFromItems(remainingItems, recipes, hybridFoods);
    const nextMeals = { ...existingDayPlan.meals };
    if (nextSlot) {
      nextMeals[moment] = nextSlot;
    } else {
      delete nextMeals[moment];
    }

    const updatedPlan: WeeklyMealPlan = {
      ...existingPlan,
      id: planId,
      userId: currentUser?.id || 'demo_user',
      weekStart,
      weekEnd,
      updatedAt: new Date().toISOString(),
      days: {
        ...existingPlan.days,
        [date]: {
          ...existingDayPlan,
          meals: nextMeals,
        },
      },
    };

    await persistWeekPlanUpdate(updatedPlan);
    showToast('Elemento quitado del horario');
  };

  const assignRecipeToSlot = async (
    date: string,
    moment: MealMoment,
    recipeId: string,
    servings: number = 1
  ): Promise<void> => {
    await addRecipeToMealSlot(date, moment, recipeId, servings);
  };

  const removeSlotFromPlan = async (date: string, moment: MealMoment): Promise<void> => {
    const { weekStart, weekEnd } = getWeekStartEnd(date);
    const planId = `plan_${weekStart.replace(/-/g, '_')}`;
    const existingPlan = getOrCreateWeekPlan(date);
    const existingDayPlan = existingPlan.days[date];
    if (!existingDayPlan) return;

    const nextMeals = { ...existingDayPlan.meals };
    delete nextMeals[moment];

    const updatedPlan: WeeklyMealPlan = {
      ...existingPlan,
      id: planId,
      userId: currentUser?.id || 'demo_user',
      weekStart,
      weekEnd,
      updatedAt: new Date().toISOString(),
      days: {
        ...existingPlan.days,
        [date]: {
          ...existingDayPlan,
          meals: nextMeals,
        },
      },
    };

    await persistWeekPlanUpdate(updatedPlan);
    showToast(`Horario ${moment} desasignado`);
  };

  const copyWeeklyPlanDayToDays = async (
    sourceDate: string,
    targetDates: string[]
  ): Promise<number> => {
    const sourcePlan = getOrCreateWeekPlan(sourceDate);
    const sourceDay = sourcePlan.days?.[sourceDate];
    const sourceMeals = sourceDay?.meals || {};
    const activeMoments = (Object.keys(sourceMeals) as MealMoment[]).filter(m => {
      const slot = sourceMeals[m];
      return Boolean(slot && normalizeSlotItems(slot, recipes).length > 0);
    });

    if (!sourceDay || activeMoments.length === 0) {
      showToast('Este día no tiene comidas planificadas para copiar.', 'info');
      return 0;
    }

    const cleanTargets = Array.from(
      new Set(targetDates.filter(d => d !== sourceDate && /^\d{4}-\d{2}-\d{2}$/.test(d)))
    );
    if (cleanTargets.length === 0) {
      showToast('Selecciona al menos un día distinto como destino.', 'warning');
      return 0;
    }

    const cloneMealsForDay = (): DayMealPlan['meals'] => {
      const cloned: DayMealPlan['meals'] = {};
      for (const moment of activeMoments) {
        const slot = sourceMeals[moment];
        if (!slot) continue;
        const rawItems = normalizeSlotItems(slot, recipes);
        const clonedItems: MealPlanEntryItem[] = rawItems.map((it, idx) => ({
          ...it,
          id: `mp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        }));
        const rebuilt = buildMealSlotFromItems(clonedItems, recipes, hybridFoods);
        if (rebuilt) {
          cloned[moment] = rebuilt;
        }
      }
      return cloned;
    };

    const targetsByWeek = new Map<string, string[]>();
    for (const targetDate of cleanTargets) {
      const { weekStart } = getWeekStartEnd(targetDate);
      const bucket = targetsByWeek.get(weekStart) || [];
      bucket.push(targetDate);
      targetsByWeek.set(weekStart, bucket);
    }

    const nowIso = new Date().toISOString();
    for (const [weekStart, datesInWeek] of targetsByWeek.entries()) {
      const { weekEnd } = getWeekStartEnd(weekStart);
      const basePlan = getOrCreateWeekPlan(datesInWeek[0]);
      const nextDays = { ...basePlan.days };
      for (const targetDate of datesInWeek) {
        const existingTarget = nextDays[targetDate] || {
          date: targetDate,
          dayLabel: targetDate,
          meals: {},
        };
        nextDays[targetDate] = {
          ...existingTarget,
          ...(sourceDay.dayType ? { dayType: sourceDay.dayType } : {}),
          meals: cloneMealsForDay(),
        };
      }
      const updatedPlan: WeeklyMealPlan = {
        ...basePlan,
        id: `plan_${weekStart.replace(/-/g, '_')}`,
        userId: currentUser?.id || 'demo_user',
        weekStart,
        weekEnd,
        updatedAt: nowIso,
        days: nextDays,
      };
      await persistWeekPlanUpdate(updatedPlan);
    }

    showToast(
      `Menú copiado a ${cleanTargets.length} ${cleanTargets.length === 1 ? 'día' : 'días'} de la semana.`,
      'success'
    );
    return cleanTargets.length;
  };

  const logPlannedMeal = async (
    date: string,
    moment: MealMoment,
    targetId?: string
  ): Promise<void> => {
    const { weekStart } = getWeekStartEnd(date);
    const slot =
      mealPlans[weekStart]?.days?.[date]?.meals?.[moment] ||
      currentMealPlan?.days?.[date]?.meals?.[moment];

    const defaultTimes: Record<MealMoment, string> = {
      desayuno: '08:00',
      almuerzo: '13:00',
      merienda: '17:00',
      cena: '20:30',
      snack: '11:00',
    };
    const dateTime = `${date}T${defaultTimes[moment] || '12:00'}`;

    const slotItems = normalizeSlotItems(slot, recipes);
    const matchingTarget = targetId
      ? slotItems.filter(it => it.id === targetId || (it.kind === 'recipe' && it.recipeId === targetId))
      : [];
    const itemsToLog = matchingTarget.length > 0 ? matchingTarget : slotItems;

    if (itemsToLog.length === 0) {
      const fallbackRecipe = targetId ? recipes.find(r => r.id === targetId) : undefined;
      if (!fallbackRecipe) {
        showToast('Comida no encontrada en el plan semanal', 'warning');
        return;
      }
      const fallbackPortions = 1;
      const scale = fallbackPortions / Math.max(1, fallbackRecipe.servings || 1);
      const totalGrams = Math.round(
        fallbackRecipe.ingredients.reduce((acc, i) => acc + (i.grams || 0), 0) * scale
      );
      await addMealLog({
        dateTime,
        moment,
        title: fallbackRecipe.name,
        description: fallbackRecipe.description || `Preparación de receta: ${fallbackRecipe.name}`,
        portion: totalGrams > 0 ? `${fallbackPortions} porción (${totalGrams} g)` : `${fallbackPortions} porción`,
        calories: Math.round((fallbackRecipe.totalNutrients.calories || 0) * scale),
        protein: Math.round((fallbackRecipe.totalNutrients.protein || 0) * scale * 10) / 10,
        carbs: Math.round((fallbackRecipe.totalNutrients.carbs || 0) * scale * 10) / 10,
        fats: Math.round((fallbackRecipe.totalNutrients.fats || 0) * scale * 10) / 10,
        fiber: Math.round((fallbackRecipe.totalNutrients.fiber || 0) * scale * 10) / 10,
        source: 'Receta',
        verified: true,
        grams: totalGrams > 0 ? totalGrams : undefined,
      });
      return;
    }

    let loggedCount = 0;
    let skippedCount = 0;

    for (const item of itemsToLog) {
      const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
      const isAlreadyLogged = mealLogs.some(
        m =>
          getLocalDateString(m.dateTime) === date &&
          m.moment === moment &&
          m.title.trim().toLowerCase() === details.title.trim().toLowerCase()
      );
      if (isAlreadyLogged) {
        skippedCount += 1;
        continue;
      }

      if (details.kind === 'food') {
        const grams = details.grams || 100;
        const created = await addMealLog({
          dateTime,
          moment,
          title: details.title,
          description: `Alimento del plan semanal (${grams} g)`,
          portion: `${grams} g`,
          calories: details.calories,
          protein: details.protein,
          carbs: details.carbs,
          fats: details.fats,
          source: 'Manual',
          verified: true,
          foodId: details.foodId,
          grams,
        });
        if (created) loggedCount += 1;
      } else {
        const portions = details.portions || 1;
        const totalGrams = details.grams || 0;
        const created = await addMealLog({
          dateTime,
          moment,
          title: details.title,
          description: details.recipe?.description || `Preparación de receta: ${details.title}`,
          portion: totalGrams > 0 ? `${portions} porción (${totalGrams} g)` : `${portions} porción`,
          calories: details.calories,
          protein: details.protein,
          carbs: details.carbs,
          fats: details.fats,
          fiber: details.fiber,
          source: 'Receta',
          verified: true,
          grams: totalGrams > 0 ? totalGrams : undefined,
        });
        if (created) loggedCount += 1;
      }
    }

    if (loggedCount === 0 && skippedCount > 0) {
      showToast(`Estas comidas ya están registradas en tu diario para ${moment}.`, 'info');
    }
  };

  const logRecipeToday = async (
    recipeId: string,
    servings: number = 1,
    moment?: MealMoment
  ): Promise<void> => {
    const recipe = recipes.find(r => r.id === recipeId);
    if (!recipe) {
      showToast('Receta no encontrada en la biblioteca', 'warning');
      return;
    }

    const today = getTodayLocalDateString();
    const targetMoment = moment || recipe.suggestedMoment || 'almuerzo';
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const safeServings = servings > 0 ? servings : 1;
    const scale = safeServings / Math.max(1, recipe.servings || 1);

    const totalGrams = Math.round(
      recipe.ingredients.reduce((acc, i) => acc + (i.grams || 0), 0) * scale
    );

    const created = await addMealLog({
      dateTime: `${today}T${timeStr}`,
      moment: targetMoment,
      title: recipe.name,
      description: recipe.description || `${safeServings} porción(es) de ${recipe.name}`,
      portion: totalGrams > 0 ? `${safeServings} porc. (${totalGrams} g)` : `${safeServings} porción`,
      calories: Math.round((recipe.totalNutrients.calories || 0) * scale),
      protein: Math.round((recipe.totalNutrients.protein || 0) * scale * 10) / 10,
      carbs: Math.round((recipe.totalNutrients.carbs || 0) * scale * 10) / 10,
      fats: Math.round((recipe.totalNutrients.fats || 0) * scale * 10) / 10,
      fiber: Math.round((recipe.totalNutrients.fiber || 0) * scale * 10) / 10,
      source: 'Receta',
      verified: true,
      grams: totalGrams > 0 ? totalGrams : undefined,
    });

    if (created) {
      setSelectedDate(today);
    }
  };

  const logDayMenuToDailyLog = async (
    date: string
  ): Promise<{ loggedCount: number; skippedCount: number }> => {
    const plan = getOrCreateWeekPlan(date);
    const dayPlan = plan.days?.[date];
    if (!dayPlan?.meals) {
      showToast('No hay comidas planificadas para ese día.', 'info');
      return { loggedCount: 0, skippedCount: 0 };
    }

    const momentsOrder: MealMoment[] = ['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'];
    const defaultTimes: Record<MealMoment, string> = {
      desayuno: '08:00',
      almuerzo: '13:00',
      merienda: '17:00',
      cena: '20:30',
      snack: '11:00',
    };

    let loggedCount = 0;
    let skippedCount = 0;
    const loggedKeysThisRun = new Set<string>();

    for (const m of momentsOrder) {
      const slot = dayPlan.meals[m];
      if (!slot) continue;

      const slotItems = normalizeSlotItems(slot, recipes);
      for (const item of slotItems) {
        const details = resolveMealPlanItemDetails(item, recipes, hybridFoods);
        const normalizedKey = `${m}__${details.title.trim().toLowerCase()}`;

        const alreadyLogged =
          loggedKeysThisRun.has(normalizedKey) ||
          mealLogs.some(
            log =>
              getLocalDateString(log.dateTime) === date &&
              log.moment === m &&
              log.title.trim().toLowerCase() === details.title.trim().toLowerCase()
          );

        if (alreadyLogged) {
          skippedCount += 1;
          continue;
        }

        const saved =
          details.kind === 'food'
            ? await addMealLog({
                dateTime: `${date}T${defaultTimes[m]}`,
                moment: m,
                title: details.title,
                description: `Alimento del plan semanal (${details.grams || 100} g)`,
                portion: `${details.grams || 100} g`,
                calories: details.calories,
                protein: details.protein,
                carbs: details.carbs,
                fats: details.fats,
                source: 'Manual',
                verified: true,
                foodId: details.foodId,
                grams: details.grams,
              })
            : await addMealLog({
                dateTime: `${date}T${defaultTimes[m]}`,
                moment: m,
                title: details.title,
                description: details.recipe?.description || `Menú planificado · ${details.title}`,
                portion:
                  details.grams && details.grams > 0
                    ? `${details.portions || 1} porción (${details.grams} g)`
                    : `${details.portions || 1} porción`,
                calories: details.calories,
                protein: details.protein,
                carbs: details.carbs,
                fats: details.fats,
                fiber: details.fiber,
                source: 'Receta',
                verified: true,
                grams: details.grams && details.grams > 0 ? details.grams : undefined,
              });

        if (saved) {
          loggedKeysThisRun.add(normalizedKey);
          loggedCount += 1;
        }
      }
    }

    setSelectedDate(date);
    if (loggedCount > 0) {
      showToast(
        `${loggedCount} comida(s) pasadas al Registro Diario${skippedCount > 0 ? ` (${skippedCount} ya registradas)` : ''}.`,
        'success'
      );
    } else if (skippedCount > 0) {
      showToast('Todas las comidas planificadas de este día ya estaban registradas en tu diario.', 'info');
    } else {
      showToast('No había comidas asignadas para registrar en este día.', 'info');
    }

    return { loggedCount, skippedCount };
  };

  const syncMealPlanToGroceries = async (planToSync?: WeeklyMealPlan): Promise<SyncSummary> => {
    const targetPlan = planToSync || currentMealPlan;
    if (!targetPlan || !targetPlan.days) {
      showToast('No hay plan semanal para sincronizar', 'warning');
      return {
        addedCount: 0,
        updatedCount: 0,
        preservedCompletedCount: 0,
        manualPreservedCount: 0,
        retiredCount: 0,
        totalItems: groceries.length,
      };
    }

    const aggregated = aggregateWeeklyMealPlan(targetPlan, recipes, hybridFoods);
    const { updatedGroceries, syncSummary } = computeIdempotentGrocerySync(groceries, aggregated);

    const previousGroceries = groceries;
    setGroceries(updatedGroceries);

    if (sessionUid && !isDemoMode) {
      const cleanItems = updatedGroceries.map(toCleanGrocery);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'shoppingList',
          entityId: '__bulk_sync__',
          method: 'UPSERT',
          payload: { mode: 'bulk_sync', items: cleanItems },
        });
        showToast('Lista de compras actualizada localmente · Se sincronizará al volver online', 'info');
        return syncSummary;
      }
      try {
        await athleteRepo.syncGroceries(sessionUid, cleanItems, { replaceExisting: true });
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'shoppingList',
            entityId: '__bulk_sync__',
            method: 'UPSERT',
            payload: { mode: 'bulk_sync', items: cleanItems },
          });
          showToast('Lista de compras actualizada localmente · Se sincronizará al volver online', 'info');
          return syncSummary;
        }
        setGroceries(previousGroceries);
        showToast(err?.message || 'Error al sincronizar la lista de compras en Neon DB.', 'warning');
        throw err;
      }
    } else if (currentUser?.id) {
      localStorage.setItem(`vigor_groceries_${currentUser.id}`, JSON.stringify(updatedGroceries));
    }

    if (syncSummary.addedCount === 0 && syncSummary.updatedCount === 0 && syncSummary.retiredCount === 0) {
      showToast(`Lista de compras al día con el menú (${syncSummary.totalItems} insumos verificados)`, 'info');
    } else {
      const messages: string[] = [];
      if (syncSummary.addedCount > 0) messages.push(`${syncSummary.addedCount} nuevos`);
      if (syncSummary.updatedCount > 0) messages.push(`${syncSummary.updatedCount} actualizados`);
      if (syncSummary.retiredCount > 0) messages.push(`${syncSummary.retiredCount} retirados`);
      if (syncSummary.preservedCompletedCount > 0) messages.push(`${syncSummary.preservedCompletedCount} comprados conservados`);
      messages.push(`${syncSummary.manualPreservedCount} manuales intactos`);
      showToast(`Sincronización: ${messages.join(' · ')}`, 'success');
    }

    return syncSummary;
  };

  const openRecipeModal = (options?: {
    mode?: 'create' | 'edit' | 'clone';
    recipe?: Recipe;
    initialMoment?: MealMoment;
  }) => {
    if (options?.recipe) {
      const inferredMode = options.mode || (options.recipe.isBaseTemplate ? 'clone' : 'edit');
      setRecipeModalData({ mode: inferredMode, recipe: options.recipe });
    } else {
      setRecipeModalData({ mode: 'create', initialMoment: options?.initialMoment });
    }
    setIsRecipeModalOpen(true);
  };

  const closeRecipeModal = () => {
    setIsRecipeModalOpen(false);
    setRecipeModalData(null);
  };

  const openAssignModal = (date: string, moment: MealMoment, currentRecipeId?: string) => {
    setAssignModalSlot({ date, moment, currentRecipeId });
    setIsAssignModalOpen(true);
  };

  const closeAssignModal = () => {
    setIsAssignModalOpen(false);
    setAssignModalSlot(null);
  };

  // Workout Gym Mode commit
  const commitActiveSet = async (weight: number, reps: number, rir: number) => {
    const e1rm = Math.round(weight * (1 + reps / 30) * 10) / 10;
    let recordedSetNumber = 1;
    setActiveWorkout(prev => {
      const nextSets = [...prev.sets];
      const activeIdx = nextSets.findIndex(s => !s.completed);
      if (activeIdx !== -1) {
        recordedSetNumber = nextSets[activeIdx].setNumber;
        nextSets[activeIdx] = {
          ...nextSets[activeIdx],
          weightKg: weight,
          reps,
          rir,
          completed: true,
          estimated1RM: e1rm,
        };
      }
      return { ...prev, sets: nextSets };
    });
    startRestTimer(150);
    showToast(`Serie registrada (${weight}kg x ${reps} @ RIR ${rir}) • 150s descanso iniciado`);

    const sessionId = `set-${Date.now()}`;
    const newRecord: WorkoutSessionRecord = {
      id: sessionId,
      userId: sessionUid || 'demo_user',
      exerciseId: activeWorkout.id,
      exerciseName: activeWorkout.name,
      date: new Date().toISOString(),
      weightKg: weight,
      reps,
      rir,
      estimated1RM: e1rm,
      completed: true,
      createdAt: new Date().toISOString(),
      executedWorkoutId: activeLiveWorkout?.id,
      setNumber: recordedSetNumber,
      setType: 'effective',
    };

    setWorkoutHistory(prev => [newRecord, ...prev]);

    if (e1rm >= 95) {
      sendPushAlert(
        '¡Hito de Sobrecarga Progresiva!',
        `Serie completada a ${weight}kg x ${reps} reps (1RM estimado: ${e1rm}kg).`,
        'entrenamiento'
      );
    }

    if (sessionUid && !isDemoMode && activeLiveWorkout?.id) {
      try {
        await athleteRepo.logWorkoutSet(sessionUid, {
          id: sessionId,
          executedWorkoutId: activeLiveWorkout.id,
          exerciseId: activeWorkout.id,
          exerciseName: activeWorkout.name,
          muscleGroup: toCleanMuscleGroup(getExerciseById(activeWorkout.id)?.muscleGroup, activeWorkout.name),
          setNumber: recordedSetNumber,
          type: 'effective',
          weightKg: weight,
          reps,
          rir,
          completed: true,
        });
      } catch (err) {
        enqueueOfflineSet(newRecord, false);
        setPendingOfflineSetsCount(getOfflinePendingSets(sessionUid, false).length);
        console.warn('Serie encolada localmente tras fallo de red:', err);
      }
    }
  };

  const addCardioSession = async (session: Omit<CardioSession, 'id'>) => {
    const tempId = `cardio_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newSession: CardioSession = { ...session, id: tempId };
    setCardioSessions(prev => [newSession, ...prev]);

    if (sessionUid && !isDemoMode) {
      const cleanPayload = { ...toCleanCardioSession(session), id: tempId };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'cardioSessions',
          entityId: tempId,
          method: 'UPSERT',
          createdLocally: true,
          payload: cleanPayload,
        });
        showToast('Sesión guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        const saved = await athleteRepo.addCardioSession(sessionUid, cleanPayload);
        const mapped = fromCleanCardioSession(saved);
        setCardioSessions(prev => prev.map(c => (c.id === tempId ? mapped : c)));
        showToast(`Sesión "${session.title}" guardada`);
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'cardioSessions',
            entityId: tempId,
            method: 'UPSERT',
            createdLocally: true,
            payload: cleanPayload,
          });
          showToast('Sesión guardada localmente · Se sincronizará al volver online', 'info');
          return;
        }
        setCardioSessions(prev => prev.filter(c => c.id !== tempId));
        showToast(err?.message || 'No se pudo guardar la sesión en el servidor', 'warning');
      }
      return;
    }

    showToast(`Sesión "${session.title}" guardada`);
  };

  const updateCardioSession = async (id: string, updates: Omit<CardioSession, 'id'>) => {
    const previous = cardioSessions.find(c => c.id === id);
    const updatedLocal: CardioSession = { ...updates, id };
    setCardioSessions(prev => prev.map(c => (c.id === id ? updatedLocal : c)));

    if (sessionUid && !isDemoMode) {
      const cleanPayload = { ...toCleanCardioSession(updates), id };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'cardioSessions',
          entityId: id,
          method: 'UPSERT',
          payload: cleanPayload,
        });
        showToast('Sesión actualizada localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        const saved = await athleteRepo.updateCardioSession(sessionUid, id, cleanPayload);
        const mapped = fromCleanCardioSession(saved);
        setCardioSessions(prev => prev.map(c => (c.id === id ? mapped : c)));
        showToast(`Sesión "${updates.title}" actualizada`);
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'cardioSessions',
            entityId: id,
            method: 'UPSERT',
            payload: cleanPayload,
          });
          showToast('Sesión actualizada localmente · Se sincronizará al volver online', 'info');
          return;
        }
        if (previous) {
          setCardioSessions(prev => prev.map(c => (c.id === id ? previous : c)));
        }
        showToast(err?.message || 'No se pudo actualizar la sesión', 'warning');
      }
      return;
    }

    showToast(`Sesión "${updates.title}" actualizada`);
  };

  const deleteCardioSession = async (id: string) => {
    const previous = cardioSessions;
    setCardioSessions(prev => prev.filter(c => c.id !== id));

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'cardioSessions',
          entityId: id,
          method: 'DELETE',
          payload: { id },
        });
        showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        await athleteRepo.deleteCardioSession(sessionUid, id);
        showToast('Sesión eliminada', 'info');
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'cardioSessions',
            entityId: id,
            method: 'DELETE',
            payload: { id },
          });
          showToast('Eliminación guardada localmente · Se sincronizará al volver online', 'info');
          return;
        }
        setCardioSessions(previous);
        showToast(err?.message || 'No se pudo eliminar la sesión', 'warning');
      }
      return;
    }

    showToast('Sesión eliminada', 'info');
  };

  const deleteExecutedWorkout = async (id: string) => {
    const previous = executedWorkoutsHistory;
    setExecutedWorkoutsHistory(prev => prev.filter(w => w.id !== id));

    if (sessionUid && !isDemoMode) {
      removeOfflinePendingWorkout(sessionUid, id, false);
      setPendingOfflineWorkoutsCount(getOfflinePendingWorkouts(sessionUid, false).length);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'workoutLogs',
          entityId: id,
          method: 'DELETE',
          payload: { id },
        });
        showToast('Entrenamiento eliminado localmente · Se sincronizará al volver online', 'info');
        return;
      }
      try {
        await athleteRepo.deleteExecutedWorkout(sessionUid, id);
        showToast('Entrenamiento eliminado correctamente', 'info');
      } catch (err: any) {
        if (isOfflineOrNetworkFailure(err)) {
          await enqueueMutationOffline(sessionUid, {
            entityType: 'workoutLogs',
            entityId: id,
            method: 'DELETE',
            payload: { id },
          });
          showToast('Entrenamiento eliminado localmente · Se sincronizará al volver online', 'info');
          return;
        }
        setExecutedWorkoutsHistory(previous);
        showToast(err?.message || 'No se pudo eliminar el entrenamiento', 'warning');
      }
      return;
    }

    showToast('Entrenamiento eliminado', 'info');
  };

  const adjustRestTimer = useCallback(
    (delta: number) => {
      const current = restTimerMetaRef.current;
      const now = Date.now();
      setIsRestCompletedAlert(false);

      if (current.isRestTimerRunning && current.restTargetEndAt !== null) {
        const currentRemainingMs = Math.max(0, current.restTargetEndAt - now);
        const nextRemainingMs = Math.max(0, Math.min(600_000, currentRemainingMs + delta * 1000));

        if (nextRemainingMs <= 0) {
          persistAndApplyRestState({
            ...current,
            restTargetEndAt: null,
            restRemainingOnPauseMs: 0,
            isRestTimerRunning: false,
            alertFiredForTargetAt: current.restTargetEndAt,
          });
          return;
        }

        const nextDurationSeconds = Math.max(
          current.restDurationSeconds,
          Math.ceil(nextRemainingMs / 1000)
        );
        persistAndApplyRestState({
          ...current,
          restTargetEndAt: now + nextRemainingMs,
          restRemainingOnPauseMs: null,
          restDurationSeconds: nextDurationSeconds,
          isRestTimerRunning: true,
          alertFiredForTargetAt: null,
        });
        return;
      }

      const baseMs =
        current.restRemainingOnPauseMs !== null
          ? current.restRemainingOnPauseMs
          : restTimerSeconds * 1000;
      const nextRemainingMs = Math.max(0, Math.min(600_000, baseMs + delta * 1000));
      const nextDurationSeconds = Math.max(
        current.restDurationSeconds,
        Math.ceil(nextRemainingMs / 1000) || 90
      );

      if (baseMs <= 0 && nextRemainingMs > 0 && delta > 0) {
        persistAndApplyRestState({
          ...current,
          restTargetEndAt: now + nextRemainingMs,
          restRemainingOnPauseMs: null,
          restDurationSeconds: nextDurationSeconds,
          isRestTimerRunning: true,
          alertFiredForTargetAt: null,
        });
        return;
      }

      persistAndApplyRestState({
        ...current,
        restTargetEndAt: null,
        restRemainingOnPauseMs: nextRemainingMs,
        restDurationSeconds: nextDurationSeconds,
        isRestTimerRunning: false,
      });
    },
    [persistAndApplyRestState, restTimerSeconds]
  );

  const resetRestTimer = useCallback(
    (customSeconds: number = 90) => {
      startRestTimer(customSeconds);
    },
    [startRestTimer]
  );

  const skipRestTimer = useCallback(() => {
    const current = restTimerMetaRef.current;
    setIsRestCompletedAlert(false);
    persistAndApplyRestState({
      ...current,
      restTargetEndAt: null,
      restRemainingOnPauseMs: 0,
      isRestTimerRunning: false,
      alertFiredForTargetAt: current.restTargetEndAt,
    });
  }, [persistAndApplyRestState]);

  const dismissRestCompletedAlert = useCallback(() => {
    setIsRestCompletedAlert(false);
  }, []);

  const toggleRestTimer = useCallback(() => {
    const current = restTimerMetaRef.current;
    const now = Date.now();
    setIsRestCompletedAlert(false);

    if (current.isRestTimerRunning && current.restTargetEndAt !== null) {
      const remainingMs = Math.max(0, current.restTargetEndAt - now);
      persistAndApplyRestState({
        ...current,
        restTargetEndAt: null,
        restRemainingOnPauseMs: remainingMs,
        isRestTimerRunning: false,
      });
      return;
    }

    const resumeMs =
      current.restRemainingOnPauseMs !== null && current.restRemainingOnPauseMs > 0
        ? current.restRemainingOnPauseMs
        : restTimerSeconds > 0
        ? restTimerSeconds * 1000
        : (current.restDurationSeconds || 90) * 1000;

    persistAndApplyRestState({
      ...current,
      restTargetEndAt: now + resumeMs,
      restRemainingOnPauseMs: null,
      isRestTimerRunning: true,
      alertFiredForTargetAt: null,
    });
  }, [persistAndApplyRestState, restTimerSeconds]);

  // Workout Routines Operations
  const createRoutineFromTemplate = async (templateId: string, customName?: string): Promise<string> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const newRoutine = instantiateRoutineFromTemplate(templateId, uid, customName);
    const updatedList = [
      newRoutine,
      ...workoutRoutines
        .filter(r => r.id !== newRoutine.id)
        .map(r => ({ ...r, isActive: false, isDefault: false })),
    ];

    setWorkoutRoutines(updatedList);
    setActiveRoutineIdState(newRoutine.id);

    if (isDemoMode || !sessionUid) {
      const demoKey = `vigor_workout_routines_${uid}`;
      localStorage.setItem(demoKey, JSON.stringify(updatedList));
      localStorage.setItem(`vigor_active_routine_${uid}`, newRoutine.id);
      setRoutineSyncStatus('synced');
      showToast(`Rutina "${newRoutine.name}" creada`, 'success');
      return newRoutine.id;
    }

    setRoutineSyncStatus('saving');
    try {
      const saved = await athleteRepo.createWorkoutRoutine(sessionUid, toCleanWorkoutRoutine(newRoutine));
      const mappedSaved = fromCleanWorkoutRoutine(saved, sessionUid);
      setWorkoutRoutines(prev =>
        prev.map(r => (r.id === newRoutine.id ? mappedSaved : r))
      );
      setRoutineSyncStatus('synced');
      showToast(`Rutina "${newRoutine.name}" guardada en la nube`, 'success');
      return mappedSaved.id;
    } catch (err) {
      setRoutineSyncStatus('error');
      throw err;
    }
  };

  const createCustomRoutine = async (
    routineData: Omit<WorkoutRoutine, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ): Promise<string> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const now = new Date().toISOString();
    const newId = `routine_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const shouldActivate = routineData.isActive ?? routineData.isDefault ?? true;
    const newRoutine: WorkoutRoutine = {
      ...routineData,
      id: newId,
      userId: uid,
      isActive: shouldActivate,
      isDefault: shouldActivate,
      createdAt: now,
      updatedAt: now,
    };

    const updatedList = shouldActivate
      ? [
          newRoutine,
          ...workoutRoutines.map(r => ({ ...r, isActive: false, isDefault: false })),
        ]
      : [newRoutine, ...workoutRoutines];

    setWorkoutRoutines(updatedList);
    if (shouldActivate || !activeRoutineIdState) {
      setActiveRoutineIdState(newRoutine.id);
    }

    if (isDemoMode || !sessionUid) {
      const demoKey = `vigor_workout_routines_${uid}`;
      localStorage.setItem(demoKey, JSON.stringify(updatedList));
      if (shouldActivate || !activeRoutineIdState) {
        localStorage.setItem(`vigor_active_routine_${uid}`, newRoutine.id);
      }
      setRoutineSyncStatus('synced');
      showToast(`Rutina "${newRoutine.name}" creada`, 'success');
      return newRoutine.id;
    }

    setRoutineSyncStatus('saving');
    try {
      const saved = await athleteRepo.createWorkoutRoutine(sessionUid, toCleanWorkoutRoutine(newRoutine));
      const mappedSaved = fromCleanWorkoutRoutine(saved, sessionUid);
      setWorkoutRoutines(prev =>
        prev.map(r => (r.id === newRoutine.id ? mappedSaved : r))
      );
      setRoutineSyncStatus('synced');
      showToast(`Rutina "${newRoutine.name}" guardada en la nube`, 'success');
      return mappedSaved.id;
    } catch (err) {
      setRoutineSyncStatus('error');
      throw err;
    }
  };

  const updateWorkoutRoutine = async (id: string, updates: Partial<WorkoutRoutine>): Promise<void> => {
    const now = new Date().toISOString();
    const explicitActive = updates.isActive !== undefined ? updates.isActive : updates.isDefault;
    let updatedTarget: WorkoutRoutine | null = null;
    const updatedList = workoutRoutines.map(r => {
      if (r.id === id) {
        const nextActive = explicitActive !== undefined ? Boolean(explicitActive) : Boolean(r.isActive ?? r.isDefault);
        updatedTarget = {
          ...r,
          ...updates,
          isActive: nextActive,
          isDefault: nextActive,
          updatedAt: now,
        };
        return updatedTarget;
      }
      if (explicitActive === true) {
        return { ...r, isActive: false, isDefault: false };
      }
      return r;
    });
    setWorkoutRoutines(updatedList);
    if (explicitActive === true) {
      setActiveRoutineIdState(id);
    }

    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    if (isDemoMode || !sessionUid) {
      const demoKey = `vigor_workout_routines_${uid}`;
      localStorage.setItem(demoKey, JSON.stringify(updatedList));
      if (explicitActive === true) {
        localStorage.setItem(`vigor_active_routine_${uid}`, id);
      }
      setRoutineSyncStatus('synced');
      return;
    }

    if (!updatedTarget) return;
    setRoutineSyncStatus('saving');
    try {
      await athleteRepo.saveWorkoutRoutine(sessionUid, toCleanWorkoutRoutine(updatedTarget));
      setRoutineSyncStatus('synced');
    } catch (err) {
      setRoutineSyncStatus('error');
      throw err;
    }
  };

  const deleteWorkoutRoutine = async (id: string): Promise<void> => {
    const target = workoutRoutines.find(r => r.id === id);
    const filtered = workoutRoutines.filter(r => r.id !== id);
    setWorkoutRoutines(filtered);
    if (activeRoutineIdState === id) {
      setActiveRoutineIdState(filtered[0]?.id || null);
    }

    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    if (isDemoMode || !sessionUid) {
      const demoKey = `vigor_workout_routines_${uid}`;
      localStorage.setItem(demoKey, JSON.stringify(filtered));
      showToast(`Rutina "${target?.name || ''}" eliminada`, 'info');
      return;
    }

    setRoutineSyncStatus('saving');
    try {
      await athleteRepo.deleteWorkoutRoutine(sessionUid, id);
      setRoutineSyncStatus('synced');
      showToast(`Rutina "${target?.name || ''}" eliminada de la nube`, 'info');
    } catch (err) {
      setRoutineSyncStatus('error');
      throw err;
    }
  };

  const createMesocycle = async (
    mesoInput: Omit<Mesocycle, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ): Promise<Mesocycle> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const now = new Date().toISOString();
    const newId = `meso_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newMeso: Mesocycle = {
      id: newId,
      userId: uid,
      name: mesoInput.name.trim(),
      routineId: mesoInput.routineId || undefined,
      goal: mesoInput.goal,
      startDate: mesoInput.startDate,
      durationWeeks: mesoInput.durationWeeks,
      status: mesoInput.status || 'active',
      notes: mesoInput.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    const previousMesocycles = mesocycles;
    const nextList: Mesocycle[] = [
      newMeso,
      ...(newMeso.status === 'active'
        ? mesocycles.map(m => (m.status === 'active' ? { ...m, status: 'paused' as const, updatedAt: now } : m))
        : mesocycles),
    ];
    setMesocycles(nextList);

    if (isDemoMode || !sessionUid) {
      localStorage.setItem(`vigor_mesocycles_${uid}`, JSON.stringify(nextList));
      showToast(`Bloque "${newMeso.name}" creado`, 'success');
      return newMeso;
    }

    const cleanRecord = toCleanMesocycle(newMeso);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await enqueueMutationOffline(sessionUid, {
        entityType: 'mesocycles',
        entityId: newMeso.id,
        method: 'UPSERT',
        payload: cleanRecord,
        createdLocally: true,
      });
      showToast(`Bloque "${newMeso.name}" guardado sin conexión · Se sincronizará al reconectar`, 'info');
      return newMeso;
    }

    try {
      const saved = await athleteRepo.createMesocycle(sessionUid, cleanRecord);
      const mapped = fromCleanMesocycle(saved, sessionUid);
      setMesocycles(prev => prev.map(m => (m.id === newMeso.id ? mapped : m)));
      showToast(`Bloque "${mapped.name}" guardado en Neon DB`, 'success');
      return mapped;
    } catch (err: any) {
      if (isOfflineOrNetworkFailure(err)) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mesocycles',
          entityId: newMeso.id,
          method: 'UPSERT',
          payload: cleanRecord,
          createdLocally: true,
        });
        showToast(`Bloque "${newMeso.name}" guardado localmente · Se sincronizará al volver online`, 'info');
        return newMeso;
      }
      setMesocycles(previousMesocycles);
      showToast(err?.message || 'Error al guardar el mesociclo en Neon DB.', 'warning');
      throw err;
    }
  };

  const updateMesocycle = async (
    id: string,
    updates: Partial<Omit<Mesocycle, 'id' | 'userId' | 'createdAt'>>
  ): Promise<void> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const existing = mesocycles.find(m => m.id === id);
    if (!existing) return;

    const now = new Date().toISOString();
    const updatedTarget: Mesocycle = {
      ...existing,
      ...updates,
      name: (updates.name !== undefined ? updates.name : existing.name).trim(),
      routineId:
        updates.routineId !== undefined ? updates.routineId || undefined : existing.routineId,
      isDeloadWeek:
        updates.isDeloadWeek !== undefined
          ? Boolean(updates.isDeloadWeek)
          : Boolean(existing.isDeloadWeek),
      notes:
        updates.notes !== undefined ? updates.notes?.trim() || undefined : existing.notes,
      updatedAt: now,
    };

    const previousMesocycles = mesocycles;
    const nextList: Mesocycle[] = mesocycles.map(m => {
      if (m.id === id) return updatedTarget;
      if (updatedTarget.status === 'active' && m.status === 'active') {
        return { ...m, status: 'paused' as const, updatedAt: now };
      }
      return m;
    });
    setMesocycles(nextList);

    if (isDemoMode || !sessionUid) {
      localStorage.setItem(`vigor_mesocycles_${uid}`, JSON.stringify(nextList));
      showToast(`Bloque "${updatedTarget.name}" actualizado`, 'success');
      return;
    }

    const cleanRecord = toCleanMesocycle(updatedTarget);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await enqueueMutationOffline(sessionUid, {
        entityType: 'mesocycles',
        entityId: updatedTarget.id,
        method: 'UPSERT',
        payload: cleanRecord,
      });
      showToast(`Bloque "${updatedTarget.name}" actualizado localmente · Se sincronizará al volver online`, 'info');
      return;
    }

    try {
      const saved = await athleteRepo.saveMesocycle(sessionUid, cleanRecord);
      const mapped = fromCleanMesocycle(saved, sessionUid);
      setMesocycles(prev => prev.map(m => (m.id === id ? mapped : m)));
      showToast(`Bloque "${mapped.name}" actualizado`, 'success');
    } catch (err: any) {
      if (isOfflineOrNetworkFailure(err)) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mesocycles',
          entityId: updatedTarget.id,
          method: 'UPSERT',
          payload: cleanRecord,
        });
        showToast(`Bloque "${updatedTarget.name}" actualizado localmente · Se sincronizará al volver online`, 'info');
        return;
      }
      setMesocycles(previousMesocycles);
      showToast(err?.message || 'Error al actualizar el mesociclo.', 'warning');
      throw err;
    }
  };

  const setMesocycleStatus = async (id: string, status: MesocycleStatus): Promise<void> => {
    await updateMesocycle(id, { status });
  };

  const toggleDeloadWeek = async (enabled?: boolean): Promise<void> => {
    const next = enabled !== undefined ? Boolean(enabled) : !isDeloadWeekActive;
    const scopeUid = sessionUid || currentUser?.id || 'demo_camilo';

    if (activeMesocycle) {
      await updateMesocycle(activeMesocycle.id, { isDeloadWeek: next });
      showToast(
        next
          ? 'Semana de descarga activada (-35% series · RIR 2-3)'
          : 'Semana de descarga finalizada · Progresión normal reactivada',
        'info'
      );
      return;
    }

    setSessionDeloadFlag(next);
    try {
      localStorage.setItem(`vigor_deload_flag_${scopeUid}`, next ? 'true' : 'false');
    } catch {}
    showToast(
      next
        ? 'Modo descarga temporal activado (-35% series · RIR 2-3)'
        : 'Modo descarga finalizado · Progresión normal reactivada',
      'info'
    );
  };

  const deleteMesocycle = async (id: string): Promise<void> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const target = mesocycles.find(m => m.id === id);
    const previousMesocycles = mesocycles;
    const nextList = mesocycles.filter(m => m.id !== id);
    setMesocycles(nextList);

    if (isDemoMode || !sessionUid) {
      localStorage.setItem(`vigor_mesocycles_${uid}`, JSON.stringify(nextList));
      showToast(`Bloque "${target?.name || ''}" eliminado`, 'info');
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await enqueueMutationOffline(sessionUid, {
        entityType: 'mesocycles',
        entityId: id,
        method: 'DELETE',
        payload: { id },
      });
      showToast(`Bloque eliminado localmente · Se sincronizará al reconectar`, 'info');
      return;
    }

    try {
      await athleteRepo.deleteMesocycle(sessionUid, id);
      showToast(`Bloque "${target?.name || ''}" eliminado de Neon DB`, 'info');
    } catch (err: any) {
      if (isOfflineOrNetworkFailure(err)) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'mesocycles',
          entityId: id,
          method: 'DELETE',
          payload: { id },
        });
        showToast(`Bloque eliminado localmente · Se sincronizará al reconectar`, 'info');
        return;
      }
      setMesocycles(previousMesocycles);
      showToast(err?.message || 'Error al eliminar el mesociclo.', 'warning');
      throw err;
    }
  };

  const addExerciseToRoutineDay = async (
    routineId: string,
    dayId: string,
    exerciseId: string,
    config?: Partial<PlannedExerciseConfig>
  ): Promise<void> => {
    const routine = workoutRoutines.find(r => r.id === routineId);
    if (!routine) return;

    const targetDay = routine.days.find(d => d.id === dayId);
    if (!targetDay) return;

    const nextOrder = targetDay.exercises.length + 1;
    const catItem = getExerciseById(exerciseId);
    const newConfig: PlannedExerciseConfig = {
      id: `cfg_${routine.id}_${dayId}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      exerciseId,
      ...(catItem?.name || config?.exerciseName
        ? { exerciseName: config?.exerciseName || catItem?.name }
        : {}),
      ...(catItem?.muscleGroup || config?.muscleGroup
        ? { muscleGroup: config?.muscleGroup || catItem?.muscleGroup }
        : {}),
      ...(catItem?.equipment || config?.equipment
        ? { equipment: config?.equipment || catItem?.equipment }
        : {}),
      ...(config?.trackingMode || catItem?.trackingMode
        ? { trackingMode: config?.trackingMode || catItem?.trackingMode }
        : {}),
      orderIndex: nextOrder,
      sets: config?.sets ?? 3,
      repsMin: config?.repsMin ?? 8,
      repsMax: config?.repsMax ?? 10,
      targetRir: config?.targetRir ?? 2,
      ...(config?.targetWeightKg !== undefined ? { targetWeightKg: config.targetWeightKg } : {}),
      restSeconds: config?.restSeconds ?? catItem?.defaultRestSeconds ?? 90,
      tempo: config?.tempo ?? '2-0-1-0',
      notes: config?.notes ?? catItem?.technicalNotes ?? '',
    };

    const updatedDays = routine.days.map(d => {
      if (d.id === dayId) {
        return {
          ...d,
          isRestDay: false,
          exercises: [...d.exercises, newConfig],
        };
      }
      return d;
    });

    await updateWorkoutRoutine(routineId, { days: updatedDays });
    showToast('Ejercicio añadido a la rutina', 'success');
  };

  const removeExerciseFromRoutineDay = async (
    routineId: string,
    dayId: string,
    configId: string
  ): Promise<void> => {
    const routine = workoutRoutines.find(r => r.id === routineId);
    if (!routine) return;

    const updatedDays = routine.days.map(d => {
      if (d.id === dayId) {
        const filtered = d.exercises.filter(ex => ex.id !== configId);
        const reindexed = filtered.map((ex, idx) => ({ ...ex, orderIndex: idx + 1 }));
        return { ...d, exercises: reindexed };
      }
      return d;
    });

    await updateWorkoutRoutine(routineId, { days: updatedDays });
    showToast('Ejercicio retirado de la rutina', 'info');
  };

  const reorderExercisesInRoutineDay = async (
    routineId: string,
    dayId: string,
    startIndex: number,
    endIndex: number
  ): Promise<void> => {
    const routine = workoutRoutines.find(r => r.id === routineId);
    if (!routine) return;

    const targetDay = routine.days.find(d => d.id === dayId);
    if (
      !targetDay ||
      startIndex < 0 ||
      endIndex < 0 ||
      startIndex >= targetDay.exercises.length ||
      endIndex >= targetDay.exercises.length
    ) {
      return;
    }

    const updatedDays = routine.days.map(d => {
      if (d.id === dayId) {
        const list = [...d.exercises];
        const [moved] = list.splice(startIndex, 1);
        list.splice(endIndex, 0, moved);
        const reindexed = list.map((ex, idx) => ({ ...ex, orderIndex: idx + 1 }));
        return { ...d, exercises: reindexed };
      }
      return d;
    });

    await updateWorkoutRoutine(routineId, { days: updatedDays });
  };

  const updateRoutineExerciseConfig = async (
    routineId: string,
    dayId: string,
    configId: string,
    updates: Partial<PlannedExerciseConfig>
  ): Promise<void> => {
    const routine = workoutRoutines.find(r => r.id === routineId);
    if (!routine) return;

    const updatedDays = routine.days.map(d => {
      if (d.id === dayId) {
        const updatedExercises = d.exercises.map(ex => {
          if (ex.id === configId) {
            return { ...ex, ...updates };
          }
          return ex;
        });
        return { ...d, exercises: updatedExercises };
      }
      return d;
    });

    await updateWorkoutRoutine(routineId, { days: updatedDays });
    showToast('Configuración del ejercicio actualizada', 'success');
  };

  // Live Workout Execution Engine
  const startLiveWorkout = async (routine: WorkoutRoutine, day: RoutineDay): Promise<string> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    let workoutId = `ewk_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const sessionStartMs = Date.now();
    const nowIso = new Date(sessionStartMs).toISOString();

    const exercisesSnapshot: LiveExerciseSession[] = day.exercises.map(cfg => {
      const resolved = resolvePlannedExerciseDisplay(cfg);
      const lastLift = getLastExerciseLift(
        cfg.exerciseId,
        resolved.name,
        executedWorkoutsHistory,
        workoutHistory
      );
      const prescribedOrLastWeight =
        cfg.targetWeightKg && cfg.targetWeightKg > 0
          ? cfg.targetWeightKg
          : lastLift && lastLift.weightKg > 0
          ? lastLift.weightKg
          : 0;
      const sets: LiveWorkoutSet[] = [];

      for (let s = 1; s <= cfg.sets; s++) {
        sets.push({
          id: `set_init_${cfg.id}_${s}_${Math.random().toString(36).substring(2, 6)}`,
          setNumber: s,
          type: 'effective',
          targetRepsMin: cfg.repsMin,
          targetRepsMax: cfg.repsMax,
          targetRir: cfg.targetRir ?? 2,
          weightKg: prescribedOrLastWeight,
          reps: cfg.repsMin,
          rir: cfg.targetRir ?? 2,
          completed: false,
          estimated1RM: 0,
        });
      }

      return {
        configId: cfg.id,
        exerciseId: cfg.exerciseId,
        exerciseName: resolved.name,
        muscleGroup: resolved.muscleGroup,
        movementPattern: (resolved.movementPattern as LiveExerciseSession['movementPattern']) || 'empuje_horizontal',
        equipment: resolved.equipment,
        trackingMode: resolved.trackingMode,
        tempo: cfg.tempo || '2-0-1-0',
        restSeconds: cfg.restSeconds || resolved.defaultRestSeconds || 120,
        notes: cfg.notes || '',
        cue:
          cfg.notes ||
          resolved.technicalNotes ||
          resolved.instructions?.[0] ||
          'Control excéntrico estricto y retracción escapular activa.',
        historicalRecord: lastLift ? lastLift.label : undefined,
        sets,
      };
    });

    if (sessionUid && !isDemoMode) {
      try {
        const created = await athleteRepo.startExecutedWorkout(sessionUid, {
          id: workoutId,
          routineId: routine.id,
          routineName: routine.name,
          routineDayId: day.id,
          routineDayName: day.shortName || day.name,
          exercisesSnapshot: toCleanExercisesSnapshot(exercisesSnapshot),
          startedAt: nowIso,
        });
        if (created?.id) {
          workoutId = created.id;
        }
      } catch (err) {
        console.warn('Error iniciando sesión en Catalyst:', err);
      }
    }

    const newWorkout: ExecutedWorkout = {
      id: workoutId,
      userId: uid,
      routineId: routine.id,
      routineName: routine.name,
      routineDayId: day.id,
      routineDayName: day.shortName || day.name,
      status: 'in_progress',
      startedAt: nowIso,
      sessionStartedAt: sessionStartMs,
      accumulatedPausedMs: 0,
      pausedAt: null,
      durationSeconds: 0,
      totalTonnageKg: 0,
      totalCompletedSets: 0,
      totalReps: 0,
      averageRir: 0,
      exercisesSnapshot,
    };

    setActiveLiveWorkout(newWorkout);
    setHasRecoveredLiveSession(false);
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(newWorkout));
    persistAndApplyRestState({
      ...DEFAULT_REST_TIMER_STATE,
      restDurationSeconds: exercisesSnapshot[0]?.restSeconds || 120,
    });

    showToast(`¡Sesión en vivo "${day.shortName || day.name}" iniciada!`, 'success');
    navigate('registro-de-entrenamiento');
    return workoutId;
  };

  const startQuickLiveWorkout = async (name: string = 'Entrenamiento Libre'): Promise<string> => {
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    let workoutId = `ewk_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const sessionStartMs = Date.now();
    const nowIso = new Date(sessionStartMs).toISOString();

    const defaultExIds = ['barbell_bench_press', 'pendlay_barbell_row', 'standing_overhead_press'];
    const exercisesSnapshot: LiveExerciseSession[] = defaultExIds.map((exId, idx) => {
      const item = getExerciseById(exId);
      const lastLift = getLastExerciseLift(
        exId,
        item?.name,
        executedWorkoutsHistory,
        workoutHistory
      );
      const baseWeight = lastLift && lastLift.weightKg > 0 ? lastLift.weightKg : 0;
      return {
        configId: `cfg_quick_${idx}`,
        exerciseId: exId,
        exerciseName: item?.name || exId,
        muscleGroup: item?.muscleGroup || 'pecho',
        movementPattern: item?.movementPattern || 'empuje_horizontal',
        equipment: item?.equipment || 'barra',
        tempo: '2-0-1-0',
        restSeconds: 120,
        cue: item?.instructions?.[0] || 'Técnica estricta y control de la fase excéntrica.',
        historicalRecord: lastLift ? lastLift.label : undefined,
        sets: [
          {
            id: `set_quick_${idx}_1`,
            setNumber: 1,
            type: 'effective',
            targetRepsMin: 8,
            targetRepsMax: 10,
            targetRir: 2,
            weightKg: baseWeight,
            reps: 8,
            rir: 2,
            completed: false,
            estimated1RM: 0,
          },
          {
            id: `set_quick_${idx}_2`,
            setNumber: 2,
            type: 'effective',
            targetRepsMin: 8,
            targetRepsMax: 10,
            targetRir: 2,
            weightKg: 75,
            reps: 8,
            rir: 2,
            completed: false,
            estimated1RM: 0,
          },
          {
            id: `set_quick_${idx}_3`,
            setNumber: 3,
            type: 'effective',
            targetRepsMin: 8,
            targetRepsMax: 10,
            targetRir: 1,
            weightKg: 75,
            reps: 7,
            rir: 1,
            completed: false,
            estimated1RM: 0,
          },
        ],
      };
    });

    if (sessionUid && !isDemoMode) {
      try {
        const created = await athleteRepo.startExecutedWorkout(sessionUid, {
          id: workoutId,
          routineName: name,
          routineDayName: 'Sesión Rápida',
          exercisesSnapshot: toCleanExercisesSnapshot(exercisesSnapshot),
          startedAt: nowIso,
        });
        if (created?.id) {
          workoutId = created.id;
        }
      } catch (err) {
        console.warn('Error iniciando sesión rápida en Catalyst:', err);
      }
    }

    const newWorkout: ExecutedWorkout = {
      id: workoutId,
      userId: uid,
      routineName: name,
      routineDayName: 'Sesión Rápida',
      status: 'in_progress',
      startedAt: nowIso,
      sessionStartedAt: sessionStartMs,
      accumulatedPausedMs: 0,
      pausedAt: null,
      durationSeconds: 0,
      totalTonnageKg: 0,
      totalCompletedSets: 0,
      totalReps: 0,
      averageRir: 0,
      exercisesSnapshot,
    };

    setActiveLiveWorkout(newWorkout);
    setHasRecoveredLiveSession(false);
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(newWorkout));
    persistAndApplyRestState({
      ...DEFAULT_REST_TIMER_STATE,
      restDurationSeconds: exercisesSnapshot[0]?.restSeconds || 120,
    });

    showToast(`¡${name} iniciado en vivo!`, 'success');
    navigate('registro-de-entrenamiento');
    return workoutId;
  };

  const commitLiveSet = async (
    exerciseIndex: number,
    weightKg: number,
    reps: number,
    rir: number,
    setType: WorkoutSetType
  ): Promise<void> => {
    if (!activeLiveWorkout) return;
    const targetEx = activeLiveWorkout.exercisesSnapshot[exerciseIndex];
    if (!targetEx) return;

    const safeWeightKg = sanitizeNumber(weightKg, 0, { min: 0, max: 1000, roundTo: 2 });
    const safeReps = sanitizeNumber(reps, 0, { min: 0, max: 1000, integer: true });
    const safeRir = sanitizeNumber(rir, 2, { min: 0, max: 10, roundTo: 1 });

    const targetSetIndex = targetEx.sets.findIndex(s => !s.completed);
    let isNewSet = false;
    let targetSet: LiveWorkoutSet;

    if (targetSetIndex === -1) {
      isNewSet = true;
      const nextNum = targetEx.sets.length + 1;
      targetSet = {
        id: `set_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        setNumber: nextNum,
        type: setType,
        weightKg: safeWeightKg,
        reps: safeReps,
        rir: safeRir,
        completed: false,
        estimated1RM: 0,
      };
    } else {
      targetSet = targetEx.sets[targetSetIndex];
    }

    const setId =
      targetSet.id && /^[A-Za-z0-9._:-]{1,128}$/.test(targetSet.id)
        ? targetSet.id
        : `set_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const epley = calculateEpley1RM(safeWeightKg, safeReps);
    const completedAt = new Date().toISOString();
    const updatedSet: LiveWorkoutSet = {
      ...targetSet,
      id: setId,
      weightKg: safeWeightKg,
      reps: safeReps,
      rir: safeRir,
      type: setType,
      completed: true,
      estimated1RM: epley.value,
      completedAt,
    };

    const updatedSets = isNewSet
      ? [...targetEx.sets, updatedSet]
      : targetEx.sets.map((s, idx) => (idx === targetSetIndex ? updatedSet : s));

    const updatedExercises = activeLiveWorkout.exercisesSnapshot.map((ex, idx) =>
      idx === exerciseIndex ? { ...ex, sets: updatedSets } : ex
    );

    const allCompletedSets = updatedExercises.flatMap(ex => ex.sets.filter(s => s.completed));
    const totalTonnageKg = calculateSessionTonnage(allCompletedSets);
    const totalCompletedSets = allCompletedSets.length;
    const totalReps = allCompletedSets.reduce((sum, s) => sum + s.reps, 0);
    const averageRir = calculateAverageRir(allCompletedSets);

    const updatedWorkout: ExecutedWorkout = {
      ...normalizeLiveWorkoutTiming(activeLiveWorkout),
      exercisesSnapshot: updatedExercises,
      durationSeconds: computeSessionElapsedSeconds(activeLiveWorkout),
      totalTonnageKg,
      totalCompletedSets,
      totalReps,
      averageRir,
    };

    setActiveLiveWorkout(updatedWorkout);
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(updatedWorkout));

    startRestTimer(targetEx.restSeconds || 90);

    const sessionRecord: WorkoutSessionRecord = {
      id: setId,
      userId: sessionUid || currentUser?.id || 'demo_camilo',
      exerciseId: targetEx.exerciseId,
      exerciseName: targetEx.exerciseName,
      date: completedAt,
      weightKg: safeWeightKg,
      reps: safeReps,
      rir: safeRir,
      estimated1RM: epley.value,
      completed: true,
      createdAt: completedAt,
      executedWorkoutId: activeLiveWorkout.id,
      setNumber: updatedSet.setNumber,
      setType,
    };

    setWorkoutHistory(prev => [sessionRecord, ...prev]);

    if (sessionUid && !isDemoMode) {
      try {
        await athleteRepo.logWorkoutSet(sessionUid, {
          id: setId,
          executedWorkoutId: activeLiveWorkout.id,
          exerciseId: targetEx.exerciseId,
          exerciseName: targetEx.exerciseName,
          muscleGroup: toCleanMuscleGroup(targetEx.muscleGroup, targetEx.exerciseName),
          setNumber: updatedSet.setNumber,
          type: setType,
          weightKg: safeWeightKg,
          reps: safeReps,
          rir: safeRir,
          completed: true,
        });
      } catch (err) {
        enqueueOfflineSet(sessionRecord, false);
        setPendingOfflineSetsCount(getOfflinePendingSets(sessionUid, false).length);
        console.warn('Serie encolada localmente tras fallo de sincronización:', err);
      }
    } else {
      const demoUid = currentUser?.id || 'demo_camilo';
      const existingSets = localStorage.getItem(`vigor_workout_sessions_${demoUid}`);
      const list = existingSets ? JSON.parse(existingSets) : [];
      localStorage.setItem(`vigor_workout_sessions_${demoUid}`, JSON.stringify([sessionRecord, ...list]));
    }

    if (epley.value >= 100) {
      sendPushAlert(
        '¡Hito de Sobrecarga Progresiva!',
        `${targetEx.exerciseName}: ${safeWeightKg} kg × ${safeReps} reps (1RM estimado: ${epley.value} kg).`,
        'entrenamiento'
      );
    }

    const typeLabel = setType === 'warmup' ? 'Aproximación' : `Serie ${updatedSet.setNumber}`;
    showToast(
      `${typeLabel} registrada: ${safeWeightKg} kg × ${safeReps} reps (1RM: ${epley.value} kg) • Descanso ${targetEx.restSeconds || 90}s`,
      'success'
    );
  };

  const addExtraLiveSet = (exerciseIndex: number, type: WorkoutSetType = 'effective') => {
    if (!activeLiveWorkout) return;
    const targetEx = activeLiveWorkout.exercisesSnapshot[exerciseIndex];
    if (!targetEx) return;

    const nextSetNumber = targetEx.sets.length + 1;
    const lastSet = targetEx.sets[targetEx.sets.length - 1];
    const newSet: LiveWorkoutSet = {
      id: `set_extra_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      setNumber: nextSetNumber,
      type,
      targetRepsMin: lastSet?.targetRepsMin || 8,
      targetRepsMax: lastSet?.targetRepsMax || 10,
      targetRir: 1,
      weightKg: lastSet?.weightKg || 60,
      reps: lastSet?.reps || 8,
      rir: 1,
      completed: false,
      estimated1RM: 0,
    };

    const updatedExercises = activeLiveWorkout.exercisesSnapshot.map((ex, idx) =>
      idx === exerciseIndex ? { ...ex, sets: [...ex.sets, newSet] } : ex
    );

    const updatedWorkout: ExecutedWorkout = {
      ...activeLiveWorkout,
      exercisesSnapshot: updatedExercises,
    };

    setActiveLiveWorkout(updatedWorkout);
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(updatedWorkout));
    showToast(`Serie extra (${type === 'dropset' ? 'Drop set' : 'Back-off'}) añadida`, 'info');
  };

  const applyLiveExerciseTarget = (
    exerciseIndex: number,
    weightKg: number | null,
    reps: number,
    suggestedSets?: number,
    perSetTargets?: PerSetProgressionTarget[]
  ) => {
    if (!activeLiveWorkout) return;
    const targetEx = activeLiveWorkout.exercisesSnapshot[exerciseIndex];
    if (!targetEx) return;

    const safeReps = sanitizeNumber(reps, 1, { min: 1, max: 1000, integer: true });
    const safeWeight =
      weightKg !== null && Number.isFinite(weightKg)
        ? sanitizeNumber(weightKg, 0, { min: 0, max: 1000, roundTo: 2 })
        : null;

    const completedSets = targetEx.sets.filter(s => s.completed);
    let pendingSets = targetEx.sets.filter(s => !s.completed);

    if (pendingSets.length === 0) {
      showToast('Todas las series de este ejercicio ya fueron registradas', 'info');
      return;
    }

    if (typeof suggestedSets === 'number' && suggestedSets >= 1) {
      const desiredPendingCount = Math.max(1, suggestedSets - completedSets.length);
      if (pendingSets.length > desiredPendingCount) {
        pendingSets = pendingSets.slice(0, desiredPendingCount);
      }
    }

    const updatedPending = pendingSets.map((s, idx) => {
      const setTarget =
        perSetTargets?.find(t => t.setNumber === s.setNumber) ??
        perSetTargets?.[s.setNumber - 1] ??
        perSetTargets?.[idx];

      const setWeight =
        setTarget && setTarget.suggestedWeightKg !== null && Number.isFinite(setTarget.suggestedWeightKg)
          ? sanitizeNumber(setTarget.suggestedWeightKg, 0, { min: 0, max: 1000, roundTo: 2 })
          : safeWeight;

      const setReps = setTarget
        ? sanitizeNumber(setTarget.suggestedReps, 1, { min: 1, max: 1000, integer: true })
        : safeReps;

      const setRir =
        setTarget && typeof setTarget.targetRir === 'number' && Number.isFinite(setTarget.targetRir)
          ? sanitizeNumber(setTarget.targetRir, 2, { min: 0, max: 10, roundTo: 1 })
          : s.targetRir;

      return {
        ...s,
        weightKg: setWeight !== null ? setWeight : s.weightKg,
        reps: setReps,
        rir: setRir,
        targetRir: setRir,
      };
    });

    const mergedSets = [...completedSets, ...updatedPending].map((s, idx) => ({
      ...s,
      setNumber: idx + 1,
    }));

    const updatedExercises = activeLiveWorkout.exercisesSnapshot.map((ex, idx) =>
      idx === exerciseIndex ? { ...ex, sets: mergedSets } : ex
    );

    const updatedWorkout: ExecutedWorkout = {
      ...activeLiveWorkout,
      exercisesSnapshot: updatedExercises,
    };

    setActiveLiveWorkout(updatedWorkout);
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(updatedWorkout));
    const repSequence = updatedPending.map(u => u.reps).join('/');
    const hasDistinctReps = new Set(updatedPending.map(u => u.reps)).size > 1;
    showToast(
      hasDistinctReps
        ? `Meta por serie aplicada: ${safeWeight !== null ? `${safeWeight} kg · ` : ''}${repSequence}`
        : safeWeight !== null
          ? `Meta sugerida aplicada: ${safeWeight} kg × ${updatedPending[0]?.reps ?? safeReps}`
          : `Meta sugerida aplicada: ${updatedPending[0]?.reps ?? safeReps}`,
      'success'
    );
  };

  const formatCloudWorkoutError = (err: unknown): { detail: string; statusCode?: number } => {
    if (err instanceof CleanSlateRepositoryError) {
      const status = err.httpStatusReceived ?? err.statusCode;
      if (err.origin === 'client_synthetic' && (err.code === 'NETWORK_ERROR' || err.code === 'REQUEST_TIMEOUT')) {
        return {
          statusCode: status,
          detail: `Sin conexión con el servidor (${err.code}): ${err.message}`,
        };
      }
      return {
        statusCode: status,
        detail: `${status ? `HTTP ${status} ` : ''}(${err.code}): ${err.message}`,
      };
    }
    if (err instanceof Error) {
      return { detail: err.message || 'Error al persistir en la nube' };
    }
    return { detail: 'Sin conexión con el servidor' };
  };

  const ensureExecutedWorkoutAndSetsPersisted = async (
    uid: string,
    workout: ExecutedWorkout
  ): Promise<void> => {
    const startHeader = () =>
      athleteRepo.startExecutedWorkout(uid, {
        id: workout.id,
        routineId: workout.routineId,
        routineName: workout.routineName,
        routineDayId: workout.routineDayId,
        routineDayName: workout.routineDayName,
        exercisesSnapshot: toCleanExercisesSnapshot(workout.exercisesSnapshot),
        startedAt: workout.startedAt,
      });

    try {
      await startHeader();
    } catch (startErr) {
      const isAlreadyExists =
        startErr instanceof CleanSlateRepositoryError && startErr.code === 'WORKOUT_ALREADY_EXISTS';
      const isOtherActive =
        startErr instanceof CleanSlateRepositoryError && startErr.code === 'ACTIVE_WORKOUT_ALREADY_OPEN';

      if (isOtherActive) {
        const openList = await athleteRepo.listExecutedWorkouts(uid, { status: 'in_progress', limit: 20 });
        for (const stale of openList.items) {
          if (stale.id !== workout.id) {
            await athleteRepo.completeExecutedWorkout(uid, stale.id, 'abandoned', {
              durationSeconds: sanitizeDurationSeconds(stale.durationSeconds || 1, 1, 86400),
              startedAt: stale.startedAt,
            });
          }
        }
        try {
          await startHeader();
        } catch (retryStartErr) {
          const existsAfterRetry =
            retryStartErr instanceof CleanSlateRepositoryError &&
            retryStartErr.code === 'WORKOUT_ALREADY_EXISTS';
          if (!existsAfterRetry) throw retryStartErr;
        }
      } else if (!isAlreadyExists) {
        throw startErr;
      }
    }

    for (const ex of workout.exercisesSnapshot) {
      for (const s of ex.sets) {
        if (!s.completed) continue;
        await athleteRepo.logWorkoutSet(uid, {
          id: s.id,
          executedWorkoutId: workout.id,
          exerciseId: ex.exerciseId,
          exerciseName: ex.exerciseName,
          muscleGroup: toCleanMuscleGroup(ex.muscleGroup, ex.exerciseName),
          setNumber: sanitizeNumber(s.setNumber, 1, { min: 1, max: 200, integer: true }),
          type: s.type || 'effective',
          weightKg: sanitizeNumber(s.weightKg, 0, { min: 0, max: 1000, roundTo: 2 }),
          reps: sanitizeNumber(s.reps, 0, { min: 0, max: 1000, integer: true }),
          rir: sanitizeNumber(s.rir, 2, { min: 0, max: 10, roundTo: 1 }),
          completed: true,
        });
        removeOfflinePendingSet(uid, s.id, false);
      }
    }
  };

  const buildCompletedWorkoutSnapshot = (
    liveWorkout: ExecutedWorkout,
    notes?: string,
    sessionRpe?: number,
    finalDurationSeconds?: number
  ): { completedWorkout: ExecutedWorkout; duration: number; safeRpe: number; safeNotes: string } => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const computedDuration = computeSessionElapsedSeconds(liveWorkout, nowMs);
    const rawDuration =
      liveWorkout.sessionStartedAt || liveWorkout.startedAt
        ? Math.max(computedDuration, finalDurationSeconds ?? 0)
        : finalDurationSeconds ?? liveWorkout.durationSeconds;
    const duration = sanitizeDurationSeconds(rawDuration, 1, 86400);
    const safeRpe = sanitizeNumber(sessionRpe, 8.5, { min: 1, max: 10, roundTo: 1 });
    const safeNotes = typeof notes === 'string' ? notes.slice(0, 2000) : '';

    const allCompletedSets = liveWorkout.exercisesSnapshot.flatMap(ex => ex.sets.filter(s => s.completed));
    const totalTonnageKg = calculateSessionTonnage(allCompletedSets);
    const totalCompletedSets = allCompletedSets.length;
    const totalReps = allCompletedSets.reduce((sum, s) => sum + sanitizeNumber(s.reps, 0, { min: 0, max: 1000, integer: true }), 0);
    const averageRir = calculateAverageRir(allCompletedSets);

    const completedWorkout: ExecutedWorkout = {
      ...liveWorkout,
      status: 'completed',
      completedAt: nowIso,
      durationSeconds: duration,
      totalTonnageKg,
      totalCompletedSets,
      totalReps,
      averageRir,
      sessionRpe: safeRpe,
      notes: safeNotes,
    };

    return { completedWorkout, duration, safeRpe, safeNotes };
  };

  const finalizeCompletedWorkoutLocally = async (
    completedWorkout: ExecutedWorkout,
    duration: number
  ): Promise<void> => {
    const nowIso = completedWorkout.completedAt || new Date().toISOString();
    setExecutedWorkoutsHistory(prev => {
      const filtered = prev.filter(w => w.id !== completedWorkout.id);
      return [completedWorkout, ...filtered];
    });
    localStorage.removeItem(LIVE_SESSION_STORAGE_KEY);
    clearPersistedRestTimerState();
    setIsRestCompletedAlert(false);
    persistAndApplyRestState({ ...DEFAULT_REST_TIMER_STATE });
    setActiveLiveWorkout(null);
    setHasRecoveredLiveSession(false);

    if (completedWorkout.routineId) {
      const parentMeso = workoutRoutines.find(r => r.id === completedWorkout.routineId) as MesocycleRoutine | undefined;
      if (parentMeso?.isMesocycle && parentMeso.mesocycleConfig) {
        const curWeek = parentMeso.mesocycleConfig.currentWeek || 1;
        const dayId = completedWorkout.routineDayId || parentMeso.days[0]?.id;
        if (dayId) {
          const currentCompleted = parentMeso.mesocycleConfig.completedSessions || [];
          const alreadyDone = currentCompleted.some(c => c.weekNumber === curWeek && c.dayId === dayId);
          const updatedCompleted = alreadyDone
            ? currentCompleted
            : [
                ...currentCompleted,
                {
                  weekNumber: curWeek,
                  dayId,
                  executedWorkoutId: completedWorkout.id,
                  completedAt: nowIso,
                },
              ];
          const curWeekObj = parentMeso.mesocycleConfig.weeks.find(w => w.weekNumber === curWeek);
          const totalWeekDays = curWeekObj ? curWeekObj.days.length : parentMeso.days.length;
          const doneThisWeek = updatedCompleted.filter(c => c.weekNumber === curWeek).length;
          const nextWeek =
            doneThisWeek >= totalWeekDays && curWeek < parentMeso.mesocycleConfig.durationWeeks
              ? curWeek + 1
              : parentMeso.mesocycleConfig.currentWeek;
          const nextWeekObj = parentMeso.mesocycleConfig.weeks.find(w => w.weekNumber === nextWeek);
          const updatedMeso: MesocycleRoutine = {
            ...parentMeso,
            days: nextWeekObj ? nextWeekObj.days : parentMeso.days,
            mesocycleConfig: {
              ...parentMeso.mesocycleConfig,
              currentWeek: nextWeek,
              completedSessions: updatedCompleted,
            },
            updatedAt: nowIso,
          };

          setWorkoutRoutines(prev => prev.map(r => (r.id === updatedMeso.id ? updatedMeso : r)));

          if (sessionUid && !isDemoMode) {
            athleteRepo
              .saveWorkoutRoutine(sessionUid, toCleanWorkoutRoutine(updatedMeso))
              .catch(e => console.warn('Aviso de actualización de progreso del mesociclo:', e));
          } else {
            const uid = sessionUid || currentUser?.id || 'demo_camilo';
            const demoKey = `vigor_workout_routines_${uid}`;
            const updatedAll = workoutRoutines.map(r => (r.id === updatedMeso.id ? updatedMeso : r));
            localStorage.setItem(demoKey, JSON.stringify(updatedAll));
          }
        }
      }
    }

    if (sessionUid && !isDemoMode) {
      setPendingOfflineSetsCount(getOfflinePendingSets(sessionUid, false).length);
      setPendingOfflineWorkoutsCount(getOfflinePendingWorkouts(sessionUid, false).length);
    }
    void duration;
  };

  const finishLiveWorkout = async (
    notes?: string,
    sessionRpe?: number,
    finalDurationSeconds?: number
  ): Promise<{ success: boolean; error?: string; statusCode?: number }> => {
    if (!activeLiveWorkout) return { success: false, error: 'No hay ninguna sesión en curso.' };

    const { completedWorkout, duration, safeRpe, safeNotes } = buildCompletedWorkoutSnapshot(
      activeLiveWorkout,
      notes,
      sessionRpe,
      finalDurationSeconds
    );

    if (sessionUid && !isDemoMode) {
      const pendingSetsForWorkout = getOfflinePendingSets(sessionUid, false).filter(
        s => s.executedWorkoutId === completedWorkout.id
      );

      const fallbackToOfflineQueue = async () => {
        for (const pendingSet of pendingSetsForWorkout) {
          removeOfflinePendingSet(sessionUid, pendingSet.id, false);
        }
        removeOfflinePendingWorkout(sessionUid, completedWorkout.id, false);
        setPendingOfflineSetsCount(getOfflinePendingSets(sessionUid, false).length);
        setPendingOfflineWorkoutsCount(getOfflinePendingWorkouts(sessionUid, false).length);

        await enqueueMutationOffline(sessionUid, {
          entityType: 'workoutLogs',
          entityId: completedWorkout.id,
          method: 'UPSERT',
          payload: {
            workout: completedWorkout,
            finalStatus: 'completed' as const,
            durationSeconds: duration,
            sessionRpe: safeRpe,
            notes: safeNotes,
          },
        });
        await finalizeCompletedWorkoutLocally(completedWorkout, duration);
        showToast('Entrenamiento guardado localmente · Se sincronizará al volver online', 'info');
        return { success: true };
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return fallbackToOfflineQueue();
      }

      const attemptComplete = async () => {
        for (const pendingSet of pendingSetsForWorkout) {
          const exItem = getExerciseById(pendingSet.exerciseId);
          await athleteRepo.logWorkoutSet(sessionUid, {
            id: pendingSet.id,
            executedWorkoutId: completedWorkout.id,
            exerciseId: pendingSet.exerciseId,
            exerciseName: pendingSet.exerciseName,
            muscleGroup: toCleanMuscleGroup(exItem?.muscleGroup, pendingSet.exerciseName),
            setNumber: sanitizeNumber(pendingSet.setNumber, 1, { min: 1, max: 200, integer: true }),
            type: (pendingSet.setType as WorkoutSetType) || 'effective',
            weightKg: sanitizeNumber(pendingSet.weightKg, 0, { min: 0, max: 1000, roundTo: 2 }),
            reps: sanitizeNumber(pendingSet.reps, 0, { min: 0, max: 1000, integer: true }),
            rir: sanitizeNumber(pendingSet.rir, 2, { min: 0, max: 10, roundTo: 1 }),
            completed: true,
          });
          removeOfflinePendingSet(sessionUid, pendingSet.id, false);
        }

        await athleteRepo.completeExecutedWorkout(sessionUid, completedWorkout.id, 'completed', {
          durationSeconds: duration,
          sessionRpe: safeRpe,
          notes: safeNotes,
          startedAt: activeLiveWorkout.startedAt,
        });
      };

      try {
        await attemptComplete();
      } catch (err) {
        if (isOfflineOrNetworkFailure(err)) {
          return fallbackToOfflineQueue();
        }

        const isNotFound =
          err instanceof CleanSlateRepositoryError &&
          (err.httpStatusReceived === 404 || err.code === 'WORKOUT_NOT_FOUND' || err.code === 'PARENT_WORKOUT_NOT_FOUND');

        const isTerminalAlready =
          err instanceof CleanSlateRepositoryError &&
          err.code === 'WORKOUT_TERMINAL_IMMUTABLE';

        if (isNotFound) {
          try {
            await ensureExecutedWorkoutAndSetsPersisted(sessionUid, completedWorkout);
            await athleteRepo.completeExecutedWorkout(sessionUid, completedWorkout.id, 'completed', {
              durationSeconds: duration,
              sessionRpe: safeRpe,
              notes: safeNotes,
              startedAt: activeLiveWorkout.startedAt,
            });
          } catch (recoveryErr) {
            if (isOfflineOrNetworkFailure(recoveryErr)) {
              return fallbackToOfflineQueue();
            }
            const diag = formatCloudWorkoutError(recoveryErr);
            showToast(`Error al finalizar en la nube (${diag.detail})`, 'warning');
            return { success: false, error: diag.detail, statusCode: diag.statusCode };
          }
        } else if (isTerminalAlready) {
          try {
            const detail = await athleteRepo.getExecutedWorkoutDetail(sessionUid, completedWorkout.id);
            if (detail.workout.status !== 'completed') {
              const diag = formatCloudWorkoutError(err);
              showToast(`Error al finalizar en la nube (${diag.detail})`, 'warning');
              return { success: false, error: diag.detail, statusCode: diag.statusCode };
            }
          } catch {
            const diag = formatCloudWorkoutError(err);
            showToast(`Error al finalizar en la nube (${diag.detail})`, 'warning');
            return { success: false, error: diag.detail, statusCode: diag.statusCode };
          }
        } else {
          const diag = formatCloudWorkoutError(err);
          showToast(`Error al finalizar en la nube (${diag.detail})`, 'warning');
          return { success: false, error: diag.detail, statusCode: diag.statusCode };
        }
      }
    } else {
      const demoUid = currentUser?.id || 'demo_camilo';
      const existing = localStorage.getItem(`vigor_executed_workouts_${demoUid}`);
      const list = existing ? JSON.parse(existing) : [];
      localStorage.setItem(`vigor_executed_workouts_${demoUid}`, JSON.stringify([completedWorkout, ...list]));
    }

    await finalizeCompletedWorkoutLocally(completedWorkout, duration);

    showToast(
      `¡Entrenamiento finalizado con éxito! Tonelaje: ${completedWorkout.totalTonnageKg.toLocaleString()} kg en ${Math.max(1, Math.round(duration / 60))} min.`,
      'success'
    );
    return { success: true };
  };

  const saveCompletedWorkoutOffline = (
    notes?: string,
    sessionRpe?: number,
    finalDurationSeconds?: number
  ): { success: boolean; error?: string } => {
    if (!activeLiveWorkout) {
      return { success: false, error: 'No hay ninguna sesión en curso.' };
    }
    const uid = sessionUid || currentUser?.id || 'demo_camilo';
    const { completedWorkout, duration, safeRpe, safeNotes } = buildCompletedWorkoutSnapshot(
      activeLiveWorkout,
      notes,
      sessionRpe,
      finalDurationSeconds
    );

    if (sessionUid && !isDemoMode) {
      const enqueued = enqueueOfflineWorkout(
        {
          id: completedWorkout.id,
          userId: uid,
          workout: completedWorkout,
          finalStatus: 'completed',
          durationSeconds: duration,
          sessionRpe: safeRpe,
          notes: safeNotes,
        },
        false
      );
      if (!enqueued) {
        return { success: false, error: 'No se pudo escribir el respaldo local en el navegador.' };
      }
      setPendingOfflineWorkoutsCount(getOfflinePendingWorkouts(uid, false).length);
    } else {
      const existing = localStorage.getItem(`vigor_executed_workouts_${uid}`);
      const list = existing ? JSON.parse(existing) : [];
      localStorage.setItem(`vigor_executed_workouts_${uid}`, JSON.stringify([completedWorkout, ...list]));
    }

    void finalizeCompletedWorkoutLocally(completedWorkout, duration);
    showToast(
      'Sesión guardada en este dispositivo. Se sincronizará con la nube automáticamente al recuperar conexión.',
      'info'
    );
    return { success: true };
  };

  const abandonLiveWorkout = async (): Promise<void> => {
    if (!activeLiveWorkout) return;
    const workoutId = activeLiveWorkout.id;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const duration = computeSessionElapsedSeconds(activeLiveWorkout, nowMs);

    const abandonedWorkout: ExecutedWorkout = {
      ...activeLiveWorkout,
      status: 'abandoned',
      completedAt: nowIso,
      durationSeconds: duration,
    };

    setExecutedWorkoutsHistory(prev => [abandonedWorkout, ...prev]);

    if (sessionUid && !isDemoMode) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await enqueueMutationOffline(sessionUid, {
          entityType: 'workoutLogs',
          entityId: workoutId,
          method: 'UPSERT',
          payload: {
            workout: abandonedWorkout,
            finalStatus: 'abandoned' as const,
            durationSeconds: duration,
          },
        });
      } else {
        try {
          await athleteRepo.completeExecutedWorkout(sessionUid, workoutId, 'abandoned', {
            durationSeconds: duration,
            startedAt: activeLiveWorkout.startedAt,
          });
        } catch (err) {
          if (isOfflineOrNetworkFailure(err)) {
            await enqueueMutationOffline(sessionUid, {
              entityType: 'workoutLogs',
              entityId: workoutId,
              method: 'UPSERT',
              payload: {
                workout: abandonedWorkout,
                finalStatus: 'abandoned' as const,
                durationSeconds: duration,
              },
            });
          } else {
            console.warn('Error registrando sesión abandonada en Catalyst:', err);
          }
        }
      }
    } else {
      const demoUid = currentUser?.id || 'demo_camilo';
      const existing = localStorage.getItem(`vigor_executed_workouts_${demoUid}`);
      const list = existing ? JSON.parse(existing) : [];
      localStorage.setItem(`vigor_executed_workouts_${demoUid}`, JSON.stringify([abandonedWorkout, ...list]));
    }

    localStorage.removeItem(LIVE_SESSION_STORAGE_KEY);
    clearPersistedRestTimerState();
    setIsRestCompletedAlert(false);
    persistAndApplyRestState({ ...DEFAULT_REST_TIMER_STATE });
    setActiveLiveWorkout(null);
    setHasRecoveredLiveSession(false);
    showToast('Sesión cancelada y registrada como abandonada', 'info');
    navigate('rutina-de-entrenamiento');
  };

  const resumeRecoveredLiveSession = () => {
    setHasRecoveredLiveSession(false);
    navigate('registro-de-entrenamiento');
    showToast('Sesión en vivo reanudada', 'success');
  };

  const discardRecoveredLiveSession = () => {
    localStorage.removeItem(LIVE_SESSION_STORAGE_KEY);
    clearPersistedRestTimerState();
    setIsRestCompletedAlert(false);
    persistAndApplyRestState({ ...DEFAULT_REST_TIMER_STATE });
    setActiveLiveWorkout(null);
    setHasRecoveredLiveSession(false);
    showToast('Sesión anterior descartada', 'info');
  };

  const toggleLiveSessionPause = useCallback(() => {
    if (!activeLiveWorkout) return;
    const currentlyPaused = activeLiveWorkout.pausedAt != null;
    const now = Date.now();

    setActiveLiveWorkout(prev => {
      if (!prev) return null;
      const normalized = normalizeLiveWorkoutTiming(prev, now);
      const updated: ExecutedWorkout =
        normalized.pausedAt != null
          ? {
              ...normalized,
              accumulatedPausedMs:
                (normalized.accumulatedPausedMs || 0) + Math.max(0, now - normalized.pausedAt),
              pausedAt: null,
            }
          : {
              ...normalized,
              pausedAt: now,
              durationSeconds: computeSessionElapsedSeconds(normalized, now),
            };
      try {
        localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });

    showToast(currentlyPaused ? 'Sesión reanudada' : 'Sesión pausada');
  }, [activeLiveWorkout, showToast]);

  const updateLiveSessionDuration = (seconds: number) => {
    setActiveLiveWorkout(prev => {
      if (!prev) return null;
      const updated = { ...prev, durationSeconds: seconds };
      try {
        localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const executeQueuedOperation = useCallback(
    async (uid: string, op: OfflineSyncOperation): Promise<void> => {
      switch (op.entityType) {
        case 'userProfile': {
          await athleteRepo.updateOwnProfile(uid, op.payload as Record<string, unknown>);
          return;
        }
        case 'preferences': {
          await athleteRepo.savePreferences(uid, op.payload as PreferencesPayload);
          return;
        }
        case 'biometrics': {
          const p = op.payload as {
            biometrics: BiometricsPayload;
            options?: { recordHistory?: boolean; logDate?: string; logNotes?: string };
          };
          await athleteRepo.saveBiometrics(uid, p.biometrics, p.options);
          return;
        }
        case 'biometricLogs': {
          await athleteRepo.addBiometricLog(
            uid,
            op.payload as {
              id?: string;
              date?: string;
              weightKg: number;
              bodyFatPct?: number;
              heightCm?: number;
              notes?: string;
            }
          );
          return;
        }
        case 'dailyLogs': {
          await athleteRepo.saveDailyLog(uid, op.entityId, op.payload as DailyLogRecord);
          return;
        }
        case 'mealLogs': {
          if (op.method === 'DELETE') {
            await athleteRepo.deleteMeal(uid, op.entityId);
            return;
          }
          const mealPayload = op.payload as Omit<MealLogRecord, 'id'> & { id?: string };
          if (op.createdLocally) {
            await athleteRepo.logMeal(uid, { ...mealPayload, id: op.entityId });
          } else {
            await athleteRepo.updateMeal(uid, op.entityId, mealPayload);
          }
          return;
        }
        case 'cardioSessions': {
          if (op.method === 'DELETE') {
            await athleteRepo.deleteCardioSession(uid, op.entityId);
            return;
          }
          const cardioPayload = op.payload as Omit<CardioSessionRecord, 'id'> & { id?: string };
          if (op.createdLocally) {
            await athleteRepo.addCardioSession(uid, { ...cardioPayload, id: op.entityId });
          } else {
            await athleteRepo.updateCardioSession(uid, op.entityId, {
              ...cardioPayload,
              id: op.entityId,
            });
          }
          return;
        }
        case 'shoppingList': {
          if (op.method === 'DELETE') {
            const p = op.payload as { mode?: string } | undefined;
            if (op.entityId === '__completed__' || p?.mode === 'clear_completed') {
              await athleteRepo.clearCompletedGroceries(uid);
            } else {
              await athleteRepo.deleteGrocery(uid, op.entityId);
            }
            return;
          }
          const p = op.payload as
            | { mode: 'create'; item: GroceryItemRecord }
            | { mode: 'patch'; patch: Partial<GroceryItemRecord> }
            | { mode: 'bulk_sync'; items: GroceryItemRecord[] };
          if (p.mode === 'create') {
            await athleteRepo.addManualGrocery(uid, p.item);
          } else if (p.mode === 'patch') {
            await athleteRepo.toggleGroceryStatus(uid, op.entityId, p.patch);
          } else if (p.mode === 'bulk_sync') {
            await athleteRepo.syncGroceries(uid, p.items, { replaceExisting: true });
          }
          return;
        }
        case 'personalFoods': {
          if (op.method === 'DELETE') {
            await athleteRepo.deletePersonalFood(op.entityId);
            return;
          }
          await athleteRepo.createPersonalFood(op.payload as HybridFoodInput);
          return;
        }
        case 'personalExercises': {
          if (op.method === 'DELETE') {
            await athleteRepo.deletePersonalExercise(op.entityId);
            return;
          }
          await athleteRepo.createPersonalExercise(op.payload as HybridExerciseInput);
          return;
        }
        case 'workoutLogs': {
          if (op.method === 'DELETE') {
            await athleteRepo.deleteExecutedWorkout(uid, op.entityId);
            return;
          }
          const p = op.payload as {
            workout: ExecutedWorkout;
            finalStatus: 'completed' | 'abandoned';
            durationSeconds: number;
            sessionRpe?: number;
            notes?: string;
          };
          await ensureExecutedWorkoutAndSetsPersisted(uid, p.workout);
          try {
            await athleteRepo.completeExecutedWorkout(uid, p.workout.id, p.finalStatus, {
              durationSeconds: sanitizeDurationSeconds(p.durationSeconds, 1, 86400),
              sessionRpe: p.sessionRpe,
              notes: p.notes,
              startedAt: p.workout.startedAt,
            });
          } catch (err) {
            if (err instanceof CleanSlateRepositoryError && err.code === 'WORKOUT_TERMINAL_IMMUTABLE') {
              const detail = await athleteRepo.getExecutedWorkoutDetail(uid, p.workout.id);
              if (detail.workout.status === p.finalStatus) {
                return;
              }
            }
            throw err;
          }
          return;
        }
        case 'mesocycles': {
          if (op.method === 'DELETE') {
            await athleteRepo.deleteMesocycle(uid, op.entityId);
            return;
          }
          const mesoPayload = op.payload as MesocycleRecord;
          if (op.createdLocally) {
            try {
              await athleteRepo.createMesocycle(uid, { ...mesoPayload, id: op.entityId });
            } catch (err) {
              if (err instanceof CleanSlateRepositoryError && err.statusCode === 409) {
                await athleteRepo.saveMesocycle(uid, { ...mesoPayload, id: op.entityId });
                return;
              }
              throw err;
            }
          } else {
            await athleteRepo.saveMesocycle(uid, { ...mesoPayload, id: op.entityId });
          }
          return;
        }
        default:
          return;
      }
    },
    []
  );

  const flushSyncQueue = useCallback(
    async (options?: {
      hydrateAfter?: boolean;
      source?: 'online' | 'visibility' | 'startup' | 'manual';
    }): Promise<void> => {
      const activeUid = sessionUid;
      if (!activeUid || isDemoMode) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const legacySetsCount = getOfflinePendingSets(activeUid, false).length;
      const legacyWorkoutsCount = getOfflinePendingWorkouts(activeUid, false).length;
      const queuedOpsCount = await getUserQueueCount(activeUid);
      const hasAnyPending = legacySetsCount > 0 || legacyWorkoutsCount > 0 || queuedOpsCount > 0;

      if (!hasAnyPending && options?.source !== 'online') {
        return;
      }

      updateNetworkSyncState({ isSyncing: true });

      const handleAuthInvalidation = async () => {
        await clearAllOfflineSnapshots();
        await clearUserQueue(activeUid);
        await clearAllSyncQueues();
        setPendingQueueOpsCount(0);
        setPendingOfflineSetsCount(0);
        setPendingOfflineWorkoutsCount(0);
        resetNetworkSyncState();
        setSessionUid(null);
        setCurrentUser(null);
        setCurrentUserRole('athlete');
        setAuthStatus('unauthenticated');
        syncToRootWithHash('login');
        setPathIfChanged('login');
        showToast('Tu sesión expiró. Inicia sesión nuevamente.', 'warning');
      };

      try {
        let verifiedActor: Record<string, unknown> | undefined;
        let verifiedUid = activeUid;

        const ensureCsrfReady = async () => {
          if (!csrfProvider.hasToken()) {
            const me = await authRepo.getMe();
            const extracted = extractSessionUid(me);
            if (!extracted || extracted !== activeUid) {
              throw new CleanSlateRepositoryError('UNAUTHENTICATED', 'Sesión inválida o cambiada.', 401, {
                origin: 'http_server',
                httpStatusReceived: 401,
              });
            }
            verifiedUid = extracted;
            verifiedActor = me.user ?? me.actor;
          }
        };

        let legacySyncedTotal = 0;

        if (legacySetsCount > 0 || legacyWorkoutsCount > 0) {
          await ensureCsrfReady();

          const workoutSummary = await syncOfflineWorkoutsForUser(activeUid, async pendingWorkout => {
            await ensureExecutedWorkoutAndSetsPersisted(activeUid, pendingWorkout.workout);
            try {
              await athleteRepo.completeExecutedWorkout(
                activeUid,
                pendingWorkout.id,
                pendingWorkout.finalStatus,
                {
                  durationSeconds: sanitizeDurationSeconds(pendingWorkout.durationSeconds, 1, 86400),
                  sessionRpe: pendingWorkout.sessionRpe,
                  notes: pendingWorkout.notes,
                  startedAt: pendingWorkout.workout.startedAt,
                }
              );
            } catch (err) {
              if (err instanceof CleanSlateRepositoryError && err.code === 'WORKOUT_TERMINAL_IMMUTABLE') {
                const detail = await athleteRepo.getExecutedWorkoutDetail(activeUid, pendingWorkout.id);
                if (detail.workout.status === pendingWorkout.finalStatus) {
                  return;
                }
              }
              throw err;
            }
          });

          const summary = await syncOfflineSetsForUser(activeUid, async pendingSet => {
            if (!pendingSet.executedWorkoutId) return;
            const exItem = getExerciseById(pendingSet.exerciseId);
            await athleteRepo.logWorkoutSet(activeUid, {
              id: pendingSet.id,
              executedWorkoutId: pendingSet.executedWorkoutId,
              exerciseId: pendingSet.exerciseId,
              exerciseName: pendingSet.exerciseName,
              muscleGroup: toCleanMuscleGroup(exItem?.muscleGroup, pendingSet.exerciseName),
              setNumber: sanitizeNumber(pendingSet.setNumber, 1, { min: 1, max: 200, integer: true }),
              type: (pendingSet.setType as WorkoutSetType) || 'effective',
              weightKg: sanitizeNumber(pendingSet.weightKg, 0, { min: 0, max: 1000, roundTo: 2 }),
              reps: sanitizeNumber(pendingSet.reps, 0, { min: 0, max: 1000, integer: true }),
              rir: sanitizeNumber(pendingSet.rir, 2, { min: 0, max: 10, roundTo: 1 }),
              completed: true,
            });
          });

          legacySyncedTotal = workoutSummary.syncedCount + summary.syncedCount;
        }

        const queueRes = await offlineSyncQueue.flushUserQueue(activeUid, {
          ensureCsrfReady,
          executeOperation: op => executeQueuedOperation(activeUid, op),
          isNetworkError: isOfflineOrNetworkFailure,
          isAuthError: isServerAuthRejection,
          isIdempotentAlreadyGoneError,
          onOperationConfirmed: remainingCount => {
            setPendingQueueOpsCount(remainingCount);
          },
        });

        const remainingSets = getOfflinePendingSets(activeUid, false);
        const remainingWorkouts = getOfflinePendingWorkouts(activeUid, false);
        setPendingOfflineSetsCount(remainingSets.length);
        setPendingOfflineWorkoutsCount(remainingWorkouts.length);
        setPendingQueueOpsCount(queueRes.remainingCount);

        if (queueRes.authRejected) {
          await handleAuthInvalidation();
          return;
        }

        const totalFlushed = legacySyncedTotal + queueRes.flushedCount;
        if (totalFlushed > 0) {
          markSyncCompleted(3000);
          if (options?.hydrateAfter !== false) {
            await hydrateRemoteWorkspace(verifiedUid, verifiedActor);
          }
        } else if (options?.source === 'online' && options?.hydrateAfter !== false) {
          const me = await authRepo.getMe();
          const meUid = extractSessionUid(me);
          if (meUid) {
            await hydrateRemoteWorkspace(meUid, me.user ?? me.actor);
          }
        }
      } catch (err) {
        if (isServerAuthRejection(err)) {
          await handleAuthInvalidation();
        } else {
          await refreshPendingQueueCount(activeUid);
          if (!isOfflineOrNetworkFailure(err)) {
            console.warn('Error en sincronización de cola offline:', err);
          }
        }
      } finally {
        updateNetworkSyncState({ isSyncing: false });
      }
    },
    [
      executeQueuedOperation,
      hydrateRemoteWorkspace,
      isDemoMode,
      refreshPendingQueueCount,
      sessionUid,
      setPathIfChanged,
      showToast,
      syncToRootWithHash,
    ]
  );

  const syncPendingOfflineSets = useCallback(async (): Promise<void> => {
    await flushSyncQueue({ hydrateAfter: true, source: 'manual' });
  }, [flushSyncQueue]);

  // Keep isolated per-user offline snapshot up-to-date when authenticated state changes
  useEffect(() => {
    if (!sessionUid || isDemoMode || authStatus !== 'authenticated' || !currentUser || isLoggingOut) {
      return;
    }

    const timer = setTimeout(() => {
      void offlineStorage.saveSnapshot(sessionUid, {
        uid: sessionUid,
        userRole: currentUserRole,
        userProfile: currentUser,
        biometrics,
        hasBiometricsConfigured,
        biometricLogs,
        athletePreferences,
        notificationPreferences,
        mealPartition,
        customRoutines: workoutRoutines,
        activeRoutineId: activeRoutineIdState,
        mesocycles,
        workoutLogs: executedWorkoutsHistory,
        workoutHistory,
        cardioSessions,
        dailyLogs: dailyLogsByDate,
        mealLogs,
        weeklyPlans: mealPlans,
        recipes,
        shoppingList: groceries,
        globalFoods,
        personalFoods,
        globalExercises,
        personalExercises,
        lastSyncedAt: lastSyncedAt || new Date().toISOString(),
      });
    }, 600);

    return () => clearTimeout(timer);
  }, [
    sessionUid,
    isDemoMode,
    authStatus,
    isLoggingOut,
    currentUser,
    currentUserRole,
    biometrics,
    hasBiometricsConfigured,
    biometricLogs,
    athletePreferences,
    notificationPreferences,
    mealPartition,
    workoutRoutines,
    activeRoutineIdState,
    mesocycles,
    executedWorkoutsHistory,
    workoutHistory,
    cardioSessions,
    dailyLogsByDate,
    mealLogs,
    mealPlans,
    recipes,
    groceries,
    globalFoods,
    personalFoods,
    globalExercises,
    personalExercises,
    lastSyncedAt,
  ]);

  useEffect(() => {
    updateNetworkSyncState({
      pendingSyncCount:
        pendingOfflineSetsCount + pendingOfflineWorkoutsCount + pendingQueueOpsCount,
    });
  }, [pendingOfflineSetsCount, pendingOfflineWorkoutsCount, pendingQueueOpsCount]);

  useEffect(() => {
    if (!sessionUid || isDemoMode) {
      setPendingOfflineSetsCount(0);
      setPendingOfflineWorkoutsCount(0);
      setPendingQueueOpsCount(0);
      registerManualSyncTrigger(null);
      return;
    }

    const pendingSets = getOfflinePendingSets(sessionUid, false);
    const pendingWorkouts = getOfflinePendingWorkouts(sessionUid, false);
    setPendingOfflineSetsCount(pendingSets.length);
    setPendingOfflineWorkoutsCount(pendingWorkouts.length);

    registerManualSyncTrigger(() =>
      flushSyncQueue({ hydrateAfter: true, source: 'manual' })
    );

    void getUserQueueCount(sessionUid).then(queueCount => {
      setPendingQueueOpsCount(queueCount);
      const totalPending = pendingSets.length + pendingWorkouts.length + queueCount;
      if (totalPending > 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) {
        void flushSyncQueue({ hydrateAfter: true, source: 'startup' });
      }
    });

    const handleOnline = () => {
      void flushSyncQueue({ hydrateAfter: true, source: 'online' });
    };

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false
      ) {
        void flushSyncQueue({ hydrateAfter: true, source: 'visibility' });
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      registerManualSyncTrigger(null);
    };
  }, [sessionUid, isDemoMode, flushSyncQueue]);

  return (
    <AppContext.Provider
      value={{
        currentPath,
        navigate,

        currentUser,
        currentUserRole,
        refreshUserClaims,
        isAuthenticated: authStatus === 'authenticated' && !!currentUser,
        isDemoMode,
        lastSyncedAt,
        authStatus,
        authError,
        unverifiedEmail,
        isLoggingOut,
        loginWithGoogle,
        completeCatalystSession,
        loginWithEmail,
        registerWithInvitation,
        registerWithEmail,
        resetPassword,
        changePassword,
        checkEmailVerification,
        sendVerificationEmail,
        startDemoMode,
        logout,
        redirectPath,
        setRedirectPath,
        isAuthModalOpen,
        openAuthModal: () => setIsAuthModalOpen(true),
        closeAuthModal: () => setIsAuthModalOpen(false),

        loadDemoTemplates,

        notifications,
        unreadNotificationCount,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        deleteNotification,
        notificationPreferences,
        updateNotificationPreferences,
        requestPushPermission,
        sendPushAlert,
        isNotificationPanelOpen,
        openNotificationPanel: () => setIsNotificationPanelOpen(true),
        closeNotificationPanel: () => setIsNotificationPanelOpen(false),
        isPreferencesModalOpen,
        openPreferencesModal: () => setIsPreferencesModalOpen(true),
        closePreferencesModal: () => setIsPreferencesModalOpen(false),

        athletePreferences,
        updateAthleteProfile,
        updateAthletePreferences,
        saveOnboardingStep,
        completeOnboarding,

        biometrics,
        biometricLogs,
        updateBiometrics,
        recordBiometricLog,
        resetBiometricsToExcel,
        revertToPreviousBiometrics,
        mealPartition,
        updateMealPartition,

        groceries,
        toggleGroceryStatus,
        addGrocery,
        editGrocery,
        resetGroceryToPlan,
        deleteGrocery,
        clearCompletedGroceries,
        regenerateFromMenu,

        mealLogs,
        addMealLog,
        updateMealLog,
        deleteMealLog,
        duplicateMealLog,
        copyMealsFromPreviousDay,
        cloneWeekMealsFromPrevious,
        dailyLogsByDate,
        setDayWaterLiters,
        adjustWaterLiters,
        updateDailyLogMeta,
        selectedDate,
        setSelectedDate,
        selectedDateFormatted,
        selectedDaySummary,
        todaySummary,
        hasBiometricsConfigured,

        isMealDrawerOpen,
        mealDrawerMoment,
        openMealDrawer: (moment?: MealMoment | unknown) => {
          const isMoment =
            typeof moment === 'string' &&
            ['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'].includes(moment);
          setMealDrawerMoment(isMoment ? (moment as MealMoment) : undefined);
          setIsMealDrawerOpen(true);
        },
        closeMealDrawer: () => {
          setMealDrawerMoment(undefined);
          setIsMealDrawerOpen(false);
        },
        isWorkoutModalOpen,
        openWorkoutModal: () => setIsWorkoutModalOpen(true),
        closeWorkoutModal: () => setIsWorkoutModalOpen(false),

        isMobileSidebarOpen,
        toggleMobileSidebar: () => setIsMobileSidebarOpen(prev => !prev),
        closeMobileSidebar: () => setIsMobileSidebarOpen(false),

        toast,
        showToast,

        activeWorkout,
        commitActiveSet,
        workoutHistory,
        restTimerSeconds,
        restTargetSeconds,
        isRestTimerRunning,
        isRestCompletedAlert,
        adjustRestTimer,
        resetRestTimer,
        toggleRestTimer,
        skipRestTimer,
        dismissRestCompletedAlert,
        cardioSessions,
        addCardioSession,
        updateCardioSession,
        deleteCardioSession,
        deleteExecutedWorkout,

        workoutRoutines,
        activeRoutine,
        activeRoutineId: activeRoutineIdState,
        routineSyncStatus,
        setActiveRoutineId,
        activateWorkoutRoutine,
        createRoutineFromTemplate,
        createCustomRoutine,
        updateWorkoutRoutine,
        deleteWorkoutRoutine,
        addExerciseToRoutineDay,
        removeExerciseFromRoutineDay,
        reorderExercisesInRoutineDay,
        updateRoutineExerciseConfig,

        mesocycles,
        activeMesocycle,
        isDeloadWeekActive,
        toggleDeloadWeek,
        createMesocycle,
        updateMesocycle,
        setMesocycleStatus,
        deleteMesocycle,

        activeLiveWorkout,
        isLiveSessionPaused,
        executedWorkoutsHistory,
        hasRecoveredLiveSession,
        startLiveWorkout,
        startQuickLiveWorkout,
        commitLiveSet,
        addExtraLiveSet,
        applyLiveExerciseTarget,
        finishLiveWorkout,
        saveCompletedWorkoutOffline,
        abandonLiveWorkout,
        resumeRecoveredLiveSession,
        discardRecoveredLiveSession,
        toggleLiveSessionPause,
        updateLiveSessionDuration,
        pendingOfflineSetsCount,
        pendingOfflineWorkoutsCount,
        syncPendingOfflineSets,

        recipes,
        addRecipe,
        updateRecipe,
        deleteRecipe,
        mealPlans,
        currentMealPlan,
        activeWeekStart,
        setActiveWeekStart,
        assignRecipeToSlot,
        addRecipeToMealSlot,
        addFoodToMealSlot,
        updateMealSlotItem,
        removeMealSlotItem,
        removeSlotFromPlan,
        logPlannedMeal,
        logRecipeToday,
        logDayMenuToDailyLog,
        copyWeeklyPlanDayToDays,
        syncMealPlanToGroceries,

        isRecipeModalOpen,
        recipeModalData,
        openRecipeModal,
        closeRecipeModal,
        isAssignModalOpen,
        assignModalSlot,
        openAssignModal,
        closeAssignModal,

        hybridFoods,
        globalFoods,
        personalFoods,
        foodsCatalogLoading,
        refreshFoodsCatalog,
        createPersonalFood,
        deletePersonalFood,
        estimateFoodWithAi,

        hybridExercises,
        globalExercises,
        personalExercises,
        exercisesCatalogLoading,
        refreshExercisesCatalog,
        createPersonalExercise,
        deletePersonalExercise,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
