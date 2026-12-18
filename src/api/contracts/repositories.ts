/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Phase 4.2 — Backend-Agnostic Repository Interfaces
 * Allows UI views and state to remain decoupled from Catalyst Advanced I/O HTTP calls
 * vs. local in-memory development mocks.
 */

import type {
  AccountStatus,
  AdminInvitationModel,
  AdminPlatformOverviewModel,
  AdminStatsModel,
  AdminUserEntityCounts,
  AuditLogModel,
  BiometricLogRecord,
  BiometricsPayload,
  CardioSessionRecord,
  DailyLogRecord,
  ExecutedWorkoutRecord,
  ExerciseTrackingMode,
  GroceryItemRecord,
  HybridExerciseRecord,
  HybridFoodCategory,
  HybridFoodRecord,
  MealLogRecord,
  MealPlanRecord,
  MesocycleRecord,
  MuscleGroup,
  NotificationRecord,
  PreferencesPayload,
  RecipeRecord,
  UserAccountModel,
  UserRole,
  WorkoutRoutineRecord,
  WorkoutSetRecord,
} from './cleanSlateModels';

export type RepositoryErrorOrigin = 'client_synthetic' | 'http_server';

export interface RepositoryErrorOptions {
  origin?: RepositoryErrorOrigin;
  httpStatusReceived?: number;
}

export class CleanSlateRepositoryError extends Error {
  public readonly origin: RepositoryErrorOrigin;
  public readonly httpStatusReceived?: number;

  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400,
    options: RepositoryErrorOptions = {}
  ) {
    super(message);
    this.name = 'CleanSlateRepositoryError';
    this.origin = options.origin ?? 'client_synthetic';
    this.httpStatusReceived = options.httpStatusReceived;
  }

  get isSyntheticClientError(): boolean {
    return this.origin === 'client_synthetic';
  }
}

export interface PartialBatchSyncDetail {
  syncId: string;
  totalBatches: number;
  completedBatches: number;
  failedBatchIndex: number;
  persistedCount: number;
  remainingItems: GroceryItemRecord[];
  cause: CleanSlateRepositoryError;
}

export class PartialBatchSyncError extends CleanSlateRepositoryError {
  public readonly atomic = false as const;
  public readonly syncId: string;
  public readonly totalBatches: number;
  public readonly completedBatches: number;
  public readonly failedBatchIndex: number;
  public readonly persistedCount: number;
  public readonly remainingItems: GroceryItemRecord[];

  constructor(detail: PartialBatchSyncDetail) {
    super(
      'PARTIAL_BATCH_SYNC_FAILED',
      `Sincronización parcial de compras (${detail.completedBatches}/${detail.totalBatches} lotes confirmados; ${detail.persistedCount} ítems persistidos; falló lote #${detail.failedBatchIndex + 1}: ${detail.cause.code}). La operación multi-lote no es atómica; reintenta resumeGrocerySyncBatch con remainingItems.`,
      detail.cause.statusCode,
      {
        origin: detail.cause.origin,
        httpStatusReceived: detail.cause.httpStatusReceived,
      }
    );
    this.name = 'PartialBatchSyncError';
    this.syncId = detail.syncId;
    this.totalBatches = detail.totalBatches;
    this.completedBatches = detail.completedBatches;
    this.failedBatchIndex = detail.failedBatchIndex;
    this.persistedCount = detail.persistedCount;
    this.remainingItems = detail.remainingItems;
  }
}

export type MockFaultMode = 'none' | 'network_error' | 'empty_workspace';

export interface CleanSlateWorkspaceSnapshot {
  isLocalDevMock: boolean;
  profile: UserAccountModel;
  biometrics: BiometricsPayload | null;
  preferences: PreferencesPayload | null;
  mealLogs: MealLogRecord[];
  recipes: RecipeRecord[];
  mealPlans: MealPlanRecord[];
  groceries: GroceryItemRecord[];
  workoutRoutines: WorkoutRoutineRecord[];
  mesocycles?: MesocycleRecord[];
  executedWorkouts: ExecutedWorkoutRecord[];
  workoutSets: WorkoutSetRecord[];
  cardioSessions: CardioSessionRecord[];
  notifications: NotificationRecord[];
  dailyLogs?: DailyLogRecord[];
  biometricLogs?: BiometricLogRecord[];
}

export interface OnboardingCompletionInput {
  displayName: string;
  goal: UserAccountModel['goal'];
  biometrics: BiometricsPayload;
  preferences: PreferencesPayload;
}

export interface IAthleteWorkspaceRepository {
  readonly modeLabel: string;
  readonly isLocalDevMock: boolean;

  hydrateWorkspace(actorUid: string): Promise<CleanSlateWorkspaceSnapshot>;
  updateOwnProfile(
    actorUid: string,
    patch: Record<string, unknown>
  ): Promise<UserAccountModel>;
  completeOnboarding(
    actorUid: string,
    input: OnboardingCompletionInput
  ): Promise<{ profile: UserAccountModel; biometrics: BiometricsPayload; preferences: PreferencesPayload }>;
  saveBiometrics(
    actorUid: string,
    payload: BiometricsPayload,
    options?: { recordHistory?: boolean; logDate?: string; logNotes?: string }
  ): Promise<BiometricsPayload>;
  listBiometricLogs(
    actorUid: string,
    options?: { startDate?: string; endDate?: string; limit?: number; startKey?: string }
  ): Promise<{ items: BiometricLogRecord[]; nextStartKey?: string }>;
  addBiometricLog(
    actorUid: string,
    input: { date?: string; weightKg: number; bodyFatPct?: number; heightCm?: number; notes?: string; id?: string }
  ): Promise<BiometricLogRecord>;
  savePreferences(actorUid: string, payload: PreferencesPayload): Promise<PreferencesPayload>;

  logMeal(actorUid: string, meal: Omit<MealLogRecord, 'id'> & { id?: string }): Promise<MealLogRecord>;
  updateMeal(
    actorUid: string,
    mealId: string,
    meal: Omit<MealLogRecord, 'id'> & { id?: string }
  ): Promise<MealLogRecord>;
  deleteMeal(actorUid: string, mealId: string): Promise<void>;

  listDailyLogs(
    actorUid: string,
    options?: { startDate?: string; endDate?: string; limit?: number; startKey?: string }
  ): Promise<{ items: DailyLogRecord[]; nextStartKey?: string }>;
  saveDailyLog(actorUid: string, date: string, log: DailyLogRecord): Promise<DailyLogRecord>;

  listRecipes(actorUid: string, options?: { limit?: number; startKey?: string }): Promise<{ items: RecipeRecord[]; nextStartKey?: string }>;
  saveRecipe(actorUid: string, recipe: RecipeRecord): Promise<RecipeRecord>;
  deleteRecipe(actorUid: string, recipeId: string): Promise<void>;

  listMealPlans(actorUid: string, options?: { limit?: number; startKey?: string }): Promise<{ items: MealPlanRecord[]; nextStartKey?: string }>;
  saveMealPlan(actorUid: string, plan: MealPlanRecord): Promise<MealPlanRecord>;

  listGroceries(actorUid: string, options?: { status?: string; limit?: number; startKey?: string }): Promise<{ items: GroceryItemRecord[]; nextStartKey?: string }>;
  syncGroceries(
    actorUid: string,
    items: GroceryItemRecord[]
  ): Promise<{ groceries: GroceryItemRecord[]; batchCalls: number }>;
  toggleGroceryStatus(
    actorUid: string,
    groceryId: string,
    patch?: Partial<Pick<GroceryItemRecord, 'status' | 'name' | 'quantity' | 'calculatedQuantity' | 'unit' | 'department' | 'notes' | 'isCustomized'>>
  ): Promise<GroceryItemRecord>;
  addManualGrocery(actorUid: string, item: Omit<GroceryItemRecord, 'id'>): Promise<GroceryItemRecord>;
  deleteGrocery(actorUid: string, groceryId: string): Promise<void>;
  clearCompletedGroceries(actorUid: string): Promise<{ deletedCount: number; batchCalls: number }>;

  listWorkoutRoutines(actorUid: string, options?: { limit?: number; startKey?: string }): Promise<{ items: WorkoutRoutineRecord[]; nextStartKey?: string }>;
  createWorkoutRoutine(
    actorUid: string,
    routine: Omit<WorkoutRoutineRecord, 'id' | 'updatedAt'> & { id?: string; updatedAt?: string }
  ): Promise<WorkoutRoutineRecord>;
  saveWorkoutRoutine(actorUid: string, routine: WorkoutRoutineRecord): Promise<WorkoutRoutineRecord>;
  deleteWorkoutRoutine(actorUid: string, routineId: string): Promise<void>;
  activateWorkoutRoutine(
    actorUid: string,
    routineId: string
  ): Promise<{ routine: WorkoutRoutineRecord; routines: WorkoutRoutineRecord[] }>;
  setDefaultRoutine(actorUid: string, routineId: string): Promise<WorkoutRoutineRecord[]>;

  listMesocycles(actorUid: string, options?: { limit?: number; startKey?: string }): Promise<{ items: MesocycleRecord[]; nextStartKey?: string }>;
  createMesocycle(
    actorUid: string,
    mesocycle: Omit<MesocycleRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }
  ): Promise<MesocycleRecord>;
  saveMesocycle(actorUid: string, mesocycle: MesocycleRecord): Promise<MesocycleRecord>;
  deleteMesocycle(actorUid: string, mesocycleId: string): Promise<void>;

  listExecutedWorkouts(
    actorUid: string,
    options?: { startDate?: string; endDate?: string; status?: 'in_progress' | 'completed' | 'abandoned'; limit?: number; startKey?: string }
  ): Promise<{ items: ExecutedWorkoutRecord[]; nextStartKey?: string }>;
  getExecutedWorkoutDetail(
    actorUid: string,
    workoutId: string
  ): Promise<{ workout: ExecutedWorkoutRecord; sets: WorkoutSetRecord[] }>;

  startExecutedWorkout(
    actorUid: string,
    input: {
      routineId?: string;
      routineName: string;
      routineDayId?: string;
      routineDayName: string;
      exercisesSnapshot: ExecutedWorkoutRecord['exercisesSnapshot'];
    }
  ): Promise<ExecutedWorkoutRecord>;

  logWorkoutSet(
    actorUid: string,
    input: Omit<WorkoutSetRecord, 'id' | 'estimated1RM' | 'completedAt'> & { id?: string }
  ): Promise<WorkoutSetRecord>;

  completeExecutedWorkout(
    actorUid: string,
    workoutId: string,
    finalStatus: 'completed' | 'abandoned',
    summary: { durationSeconds: number; sessionRpe?: number; notes?: string }
  ): Promise<ExecutedWorkoutRecord>;

  listCardioSessions(
    actorUid: string,
    options?: { startDate?: string; endDate?: string; limit?: number; startKey?: string }
  ): Promise<{ items: CardioSessionRecord[]; nextStartKey?: string }>;
  addCardioSession(
    actorUid: string,
    session: Omit<CardioSessionRecord, 'id'>
  ): Promise<CardioSessionRecord>;
  updateCardioSession(
    actorUid: string,
    cardioId: string,
    session: Omit<CardioSessionRecord, 'id'> & { id?: string }
  ): Promise<CardioSessionRecord>;
  deleteCardioSession(actorUid: string, cardioId: string): Promise<void>;
  deleteExecutedWorkout(actorUid: string, workoutId: string): Promise<void>;

  listNotifications(
    actorUid: string,
    options?: { unreadOnly?: boolean; limit?: number; startKey?: string }
  ): Promise<{ items: NotificationRecord[]; nextStartKey?: string }>;
  createNotification(
    actorUid: string,
    notification: Omit<NotificationRecord, 'id' | 'createdAt' | 'read'>
  ): Promise<NotificationRecord>;
  markNotificationRead(actorUid: string, notificationId: string, read?: boolean): Promise<NotificationRecord>;
  markAllNotificationsRead(actorUid: string): Promise<NotificationRecord[]>;
  deleteNotification(actorUid: string, notificationId: string): Promise<void>;

  parseMealWithAi(description: string, mealMoment?: string): Promise<AiParseMealResult>;
  generateWeeklyCoachWithAi(options?: {
    forceRefresh?: boolean;
    windowDays?: 14 | 28;
  }): Promise<AiWeeklyCoachResult>;
  getCachedWeeklyCoachWithAi?(windowDays?: 14 | 28): Promise<AiWeeklyCoachResult | null>;
  generateRoutineWithAi(input: AiGenerateRoutineInput): Promise<AiGeneratedRoutineDraft>;
  analyzeRoutineCoachWithAi(options?: {
    forceRefresh?: boolean;
    windowDays?: 28 | 42;
  }): Promise<AiRoutineCoachResult>;
  getCachedRoutineCoachWithAi?(windowDays?: 28 | 42): Promise<AiRoutineCoachResult | null>;

  listHybridFoods(): Promise<{
    globalFoods: HybridFoodRecord[];
    personalFoods: HybridFoodRecord[];
    foods: HybridFoodRecord[];
  }>;
  createPersonalFood(input: HybridFoodInput): Promise<HybridFoodRecord>;
  deletePersonalFood(foodId: string): Promise<void>;
  estimateFoodWithAi(name: string): Promise<AiEstimateFoodResult>;

  listHybridExercises(): Promise<{
    globalExercises: HybridExerciseRecord[];
    personalExercises: HybridExerciseRecord[];
    exercises: HybridExerciseRecord[];
  }>;
  createPersonalExercise(input: HybridExerciseInput): Promise<HybridExerciseRecord>;
  deletePersonalExercise(exerciseId: string): Promise<void>;
}

export interface HybridFoodInput {
  id?: string;
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel?: string;
}

export interface HybridExerciseInput {
  id?: string;
  name: string;
  muscleSubgroup: MuscleGroup;
  equipment?: string;
  trackingMode?: ExerciseTrackingMode;
  defaultRestSeconds?: number;
  technicalNotes?: string;
}

export interface AiEstimateFoodResult {
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
}

export interface AiParsedMealItem {
  name: string;
  grams: number;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatsG: number;
  confidenceNote: string;
}

export interface AiParseMealResult {
  items: AiParsedMealItem[];
  summary: string;
}

export interface AiWeeklyCoachResult {
  headline: string;
  strengths: string[];
  adjustments: string[];
  nextWeekFocus: string[];
  generatedAt: string;
  windowStartDate: string;
  windowEndDate: string;
  cached?: boolean;
  hasCached?: boolean;
  metricsSnapshot?: {
    strength?: {
      completedWorkouts: number;
      scheduledWorkouts?: number | null;
      effectiveSets: number;
      totalTonnageKg: number;
      avgEffectiveRir?: number | null;
    };
    runningAndCardio?: {
      runningSessions: number;
      totalRunningKm: number;
      avgWeeklyRunningKm?: number;
      maxLongRunKm?: number;
      avgRunningPaceFormatted: string;
    };
    nutritionAndHydration?: {
      loggedDaysCount: number;
      avgDailyCalories: number;
      avgDailyProteinG: number;
      calorieAdherencePct: number | null;
      proteinAdherencePct: number | null;
      avgWaterLiters: number;
    };
    bodyWeight?: {
      latestWeightKg: number | null;
      delta14dKg: number | null;
    };
  };
}

export interface AiGenerateRoutineInput {
  goal: 'hipertrofia' | 'fuerza' | 'recomposicion' | 'resistencia';
  daysPerWeek: number;
  experienceLevel: 'principiante' | 'intermedio' | 'avanzado';
  focusNotes?: string;
}

export interface AiGeneratedRoutineExerciseDraft {
  name: string;
  muscleGroup:
    | 'cuadriceps'
    | 'isquiosurales'
    | 'gluteos'
    | 'pantorrillas'
    | 'aductores_abductores'
    | 'pectoral'
    | 'deltoide_anterior'
    | 'deltoide_lateral'
    | 'triceps'
    | 'dorsal_ancho'
    | 'espalda_alta_trapecio'
    | 'deltoide_posterior'
    | 'biceps'
    | 'antebrazos'
    | 'core_abdomen'
    | 'pecho'
    | 'espalda'
    | 'hombros'
    | 'isquios'
    | 'gemelos'
    | 'core'
    | 'cuerpo_completo';
  sets: number;
  repRange: string;
  targetRir: number;
  restSeconds: number;
  notes: string;
}

export interface AiGeneratedRoutineDayDraft {
  dayNumber: number;
  name: string;
  isRestDay: boolean;
  focusDescription: string;
  exercises: AiGeneratedRoutineExerciseDraft[];
}

export interface AiGeneratedRoutineDraft {
  name: string;
  goal: 'hipertrofia' | 'fuerza' | 'recomposicion' | 'resistencia';
  frequencyDays: number;
  description: string;
  days: AiGeneratedRoutineDayDraft[];
}

export interface AiRoutineCoachResult {
  deloadRecommended: boolean;
  fatigueLevel: 'bajo' | 'moderado' | 'alto';
  headline: string;
  progressionInsights: string[];
  deloadProtocol: {
    reason: string;
    volumeReductionPercent: number;
    intensityNote: string;
    durationDays: number;
  };
  generatedAt: string;
  windowStartDate: string;
  windowEndDate: string;
  cached?: boolean;
  hasCached?: boolean;
  metricsSnapshot?: {
    activeRoutine?: {
      id: string;
      name: string;
      goal: string;
      frequencyDays: number;
      totalPlannedWeeklySets: number;
    } | null;
    strength28d?: {
      completedWorkouts: number;
      scheduledWorkouts?: number | null;
      totalEffectiveSets: number;
      totalTonnageKg: number;
      avgEffectiveRir: number | null;
      avgSessionRpe: number | null;
    };
    runningAndCardio28d?: {
      runningSessions: number;
      totalRunningKm: number;
      avgWeeklyRunningKm?: number;
      maxLongRunKm?: number;
      avgRunningPaceFormatted: string;
      totalCardioMinutes: number;
    };
  };
}

export interface AdminDirectoryFilter {
  searchQuery?: string;
  role?: UserRole | 'all';
  accountStatus?: AccountStatus | 'all';
  emailVerified?: boolean | 'all';
  sortBy?: 'createdAt' | 'lastSignInAt' | 'displayName' | 'email';
  sortOrder?: 'asc' | 'desc';
}

export interface IAdminGovernanceRepository {
  listUsers(actorUid: string, filter?: AdminDirectoryFilter): Promise<UserAccountModel[]>;
  getStats(actorUid: string): Promise<AdminStatsModel>;
  getOverview(actorUid: string): Promise<AdminPlatformOverviewModel>;
  getUserDetail(
    actorUid: string,
    targetUid: string
  ): Promise<{ user: UserAccountModel; recentLogs: AuditLogModel[]; entityCounts?: AdminUserEntityCounts }>;
  listInvitations(
    actorUid: string,
    filter?: { email?: string; status?: AdminInvitationModel['status'] | 'all'; limit?: number; startKey?: string }
  ): Promise<AdminInvitationModel[]>;
  createInvitation(
    actorUid: string,
    targetEmail: string,
    targetRole: 'athlete' | 'nutritionist' | 'admin'
  ): Promise<AdminInvitationModel>;
  revokeInvitation(actorUid: string, inviteId: string, reason?: string): Promise<AdminInvitationModel>;
  redeemInvitationPreview(
    callerUid: string,
    inviteId: string,
    rawToken: string
  ): Promise<{ assignedRole: UserRole; roleVersion: number }>;
  setUserStatus(
    actorUid: string,
    targetUid: string,
    newStatus: AccountStatus,
    reason?: string
  ): Promise<UserAccountModel>;
  setUserRole(
    actorUid: string,
    targetUid: string,
    newRole: UserRole,
    reason?: string
  ): Promise<UserAccountModel>;
  requestPasswordReset(actorUid: string, targetUid: string): Promise<{ emailSentTo: string }>;
  listAuditLogs(
    actorUid: string,
    filter?: { action?: string; targetUid?: string; month?: string }
  ): Promise<AuditLogModel[]>;

  createGlobalFood(input: HybridFoodInput): Promise<HybridFoodRecord>;
  updateGlobalFood(foodId: string, input: HybridFoodInput): Promise<HybridFoodRecord>;
  deleteGlobalFood(foodId: string): Promise<void>;
  bulkImportGlobalFoods(
    items: HybridFoodInput[]
  ): Promise<{ insertedCount: number; updatedCount: number; items: HybridFoodRecord[] }>;

  createGlobalExercise(input: HybridExerciseInput): Promise<HybridExerciseRecord>;
  updateGlobalExercise(exerciseId: string, input: HybridExerciseInput): Promise<HybridExerciseRecord>;
  deleteGlobalExercise(exerciseId: string): Promise<void>;
  bulkImportGlobalExercises(
    items: HybridExerciseInput[]
  ): Promise<{ insertedCount: number; updatedCount: number; items: HybridExerciseRecord[] }>;
}
