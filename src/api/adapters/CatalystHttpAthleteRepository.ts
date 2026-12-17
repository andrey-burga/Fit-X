/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Phase 4.2.2 — Hardened Catalyst HTTP Athlete Repository Adapter
 *
 * Strictly bound ONLY to the verified canonical routes in `CLEAN_SLATE_ENDPOINT_CATALOG`.
 * - Runs client-side domain validators before transmitting payloads.
 * - Chunks grocery sync strictly <= 25 items per `PUT /api/v1/athlete/groceries/sync` call.
 * - Reports partial multi-batch failures honestly via `PartialBatchSyncError` (`atomic: false`)
 *   and supports idempotent recovery via `resumeGrocerySyncBatch` without duplicate records.
 * - Never invents unverified `/api/v1/*` routes and never falls back silently to mock data.
 */

import {
  CATALYST_BUDGET_LIMITS,
  type BiometricLogRecord,
  type BiometricsPayload,
  type CardioSessionRecord,
  type DailyLogRecord,
  type ExecutedWorkoutRecord,
  type GroceryItemRecord,
  type HybridExerciseRecord,
  type HybridFoodRecord,
  type MealLogRecord,
  type MealPlanRecord,
  type MesocycleRecord,
  type NotificationRecord,
  type PreferencesPayload,
  type RecipeRecord,
  type UserAccountModel,
  type WorkoutRoutineRecord,
  type WorkoutSetRecord,
} from '../contracts/cleanSlateModels';
import {
  CleanSlateRepositoryError,
  PartialBatchSyncError,
  type AiEstimateFoodResult,
  type AiGeneratedRoutineDraft,
  type AiGenerateRoutineInput,
  type AiParseMealResult,
  type AiRoutineCoachResult,
  type AiWeeklyCoachResult,
  type CleanSlateWorkspaceSnapshot,
  type HybridExerciseInput,
  type HybridFoodInput,
  type IAthleteWorkspaceRepository,
  type OnboardingCompletionInput,
} from '../contracts/repositories';
import {
  validateBiometricLogInput,
  validateBiometricsInput,
  validateCardioInput,
  validateDailyLogInput,
  validateGroceryInput,
  validateHybridExerciseInput,
  validateHybridFoodInput,
  validateMealLogInput,
  validateMealPlanInput,
  validateMesocycleInput,
  validateNotificationInput,
  validateProfileSelfUpdateInput,
  validateRecipeInput,
  validateWorkoutRoutineInput,
  validateWorkoutSetInput,
} from '../domain/validators';
import { CatalystHttpTransport, type HttpTransportConfig } from './httpTransport';
import {
  sanitizeDurationSeconds,
  sanitizeNullableNumber,
  sanitizeNumber,
} from '../../utils/numberInput';

function unwrapItemList<T>(rawList: unknown): T[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map(entry => {
    if (entry && typeof entry === 'object' && 'payload' in entry && typeof (entry as any).payload === 'object') {
      const e = entry as { entityId?: string; id?: string; payload: Record<string, unknown> };
      return {
        ...(e.payload as unknown as T),
        id: (e.payload as { id?: string }).id ?? e.id ?? e.entityId,
      } as T;
    }
    return entry as T;
  });
}

function unwrapSinglePayload<T>(raw: unknown): T | null {
  if (!raw || typeof raw !== 'object') return null;
  if ('payload' in raw && typeof (raw as any).payload === 'object' && (raw as any).payload !== null) {
    const e = raw as { entityId?: string; id?: string; payload: Record<string, unknown> };
    const fallbackId =
      e.payload.id ??
      e.id ??
      (e.entityId && e.entityId !== 'current' && e.entityId !== 'settings' ? e.entityId : undefined);
    return (fallbackId !== undefined ? { ...e.payload, id: fallbackId } : e.payload) as unknown as T;
  }
  return raw as T;
}

function assertSafeIdentifier(id: string, fieldName: string): string {
  const safe = id.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(safe) || safe === '.' || safe.includes('..') || safe.includes('#')) {
    throw new CleanSlateRepositoryError(
      'INVALID_PATH_PARAMETER',
      `El identificador '${fieldName}' contiene caracteres no permitidos o longitud inválida.`,
      400,
      { origin: 'client_synthetic' }
    );
  }
  return safe;
}

export class CatalystHttpAthleteRepository implements IAthleteWorkspaceRepository {
  readonly modeLabel = 'Adaptador HTTP Clean-Slate (contrato Catalyst Advanced I/O — paridad 56 rutas)';
  readonly isLocalDevMock = false;

  private readonly transport: CatalystHttpTransport;

  constructor(configOrTransport: HttpTransportConfig | CatalystHttpTransport) {
    this.transport =
      configOrTransport instanceof CatalystHttpTransport
        ? configOrTransport
        : new CatalystHttpTransport(configOrTransport);
  }

  async hydrateWorkspace(_actorUid: string): Promise<CleanSlateWorkspaceSnapshot> {
    const res = await this.transport.request<{ workspace?: Record<string, unknown> }>({
      method: 'GET',
      path: '/api/v1/athlete/workspace',
    });

    const raw = (res.data?.workspace ?? res.data) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || !raw.profile) {
      throw new CleanSlateRepositoryError(
        'INVALID_WORKSPACE_PAYLOAD',
        'La respuesta de GET /api/v1/athlete/workspace no incluye el perfil obligatorio del atleta.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      isLocalDevMock: false,
      profile: raw.profile as UserAccountModel,
      biometrics: unwrapSinglePayload<BiometricsPayload>(raw.biometrics),
      preferences: unwrapSinglePayload<PreferencesPayload>(raw.preferences),
      mealLogs: unwrapItemList<MealLogRecord>(raw.mealLogs),
      recipes: unwrapItemList<RecipeRecord>(raw.recipes),
      mealPlans: unwrapItemList<MealPlanRecord>(raw.mealPlans),
      groceries: unwrapItemList<GroceryItemRecord>(raw.groceries),
      workoutRoutines: unwrapItemList<WorkoutRoutineRecord>(raw.workoutRoutines),
      mesocycles: unwrapItemList<MesocycleRecord>(raw.mesocycles),
      executedWorkouts: unwrapItemList<ExecutedWorkoutRecord>(raw.executedWorkouts),
      workoutSets: unwrapItemList<WorkoutSetRecord>(raw.workoutSets),
      cardioSessions: unwrapItemList<CardioSessionRecord>(raw.cardioSessions),
      notifications: unwrapItemList<NotificationRecord>(raw.notifications),
      dailyLogs: unwrapItemList<DailyLogRecord>(raw.dailyLogs),
      biometricLogs: unwrapItemList<BiometricLogRecord>(raw.biometricLogs),
    };
  }

  async updateOwnProfile(_actorUid: string, patch: Record<string, unknown>): Promise<UserAccountModel> {
    validateProfileSelfUpdateInput(patch);
    const res = await this.transport.request<{ profile: UserAccountModel }>({
      method: 'PATCH',
      path: '/api/v1/athlete/profile',
      body: patch,
    });
    if (!res.data?.profile) {
      throw new CleanSlateRepositoryError(
        'INVALID_PROFILE_RESPONSE',
        'PATCH /api/v1/athlete/profile no devolvió el perfil actualizado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return res.data.profile;
  }

  async completeOnboarding(
    _actorUid: string,
    input: OnboardingCompletionInput
  ): Promise<{ profile: UserAccountModel; biometrics: BiometricsPayload; preferences: PreferencesPayload }> {
    validateBiometricsInput(input.biometrics as unknown as Record<string, unknown>);
    const res = await this.transport.request<{
      completed?: boolean;
      profile?: UserAccountModel;
      biometrics?: BiometricsPayload;
      preferences?: PreferencesPayload;
    }>({
      method: 'POST',
      path: '/api/v1/athlete/onboarding/complete',
      body: input,
    });

    if (!res.data?.profile) {
      throw new CleanSlateRepositoryError(
        'INVALID_ONBOARDING_RESPONSE',
        'POST /api/v1/athlete/onboarding/complete no devolvió el perfil actualizado.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      profile: res.data.profile,
      biometrics: res.data.biometrics ?? input.biometrics,
      preferences: res.data.preferences ?? { ...input.preferences, onboardingCompleted: true },
    };
  }

  async queryMealsByDateRange(
    startDateIso: string,
    endDateIso: string,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<{ items: MealLogRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/meals',
      query: {
        startDate: startDateIso,
        endDate: endDateIso,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 50),
        startKey: options.startKey,
      },
    });
    return {
      items: unwrapItemList<MealLogRecord>(res.data?.items),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async logMeal(
    _actorUid: string,
    meal: Omit<MealLogRecord, 'id'> & { id?: string }
  ): Promise<MealLogRecord> {
    validateMealLogInput(meal as unknown as Record<string, unknown>);
    if (meal.id !== undefined) {
      assertSafeIdentifier(meal.id, 'meal.id');
    }
    const res = await this.transport.request<{ item?: unknown; meal?: MealLogRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/meals',
      body: meal,
    });
    const unwrapped = res.data?.meal ?? unwrapSinglePayload<MealLogRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_MEAL_RESPONSE',
        'POST /api/v1/athlete/meals no devolvió el registro creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async updateMeal(
    _actorUid: string,
    mealId: string,
    meal: Omit<MealLogRecord, 'id'> & { id?: string }
  ): Promise<MealLogRecord> {
    const safeId = assertSafeIdentifier(mealId, 'mealId');
    validateMealLogInput(meal as unknown as Record<string, unknown>);
    const res = await this.transport.request<{ item?: unknown; meal?: MealLogRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/meals/${encodeURIComponent(safeId)}`,
      body: { ...meal, id: safeId },
    });
    const unwrapped = res.data?.meal ?? unwrapSinglePayload<MealLogRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_MEAL_RESPONSE',
        'PUT /api/v1/athlete/meals/:mealId no devolvió el registro actualizado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async listDailyLogs(
    _actorUid: string,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<{ items: DailyLogRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; dailyLogs?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/daily-logs',
      query: {
        startDate: options.startDate,
        endDate: options.endDate,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    const rawList = res.data?.items ?? res.data?.dailyLogs;
    return {
      items: unwrapItemList<DailyLogRecord>(rawList),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async saveDailyLog(
    _actorUid: string,
    date: string,
    log: DailyLogRecord
  ): Promise<DailyLogRecord> {
    const safeDate = assertSafeIdentifier(date, 'date');
    const normalizedPayload: DailyLogRecord = {
      ...log,
      id: safeDate,
      date: safeDate,
    };
    validateDailyLogInput(normalizedPayload as unknown as Record<string, unknown>);
    const res = await this.transport.request<{ item?: unknown; dailyLog?: DailyLogRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/daily-logs/${encodeURIComponent(safeDate)}`,
      body: normalizedPayload,
    });
    return res.data?.dailyLog ?? unwrapSinglePayload<DailyLogRecord>(res.data?.item) ?? normalizedPayload;
  }

  async listRecipes(
    _actorUid: string,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<{ items: RecipeRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/recipes',
      query: {
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    return { items: unwrapItemList<RecipeRecord>(res.data?.items), nextStartKey: res.data?.nextStartKey };
  }

  async saveRecipe(_actorUid: string, recipe: RecipeRecord): Promise<RecipeRecord> {
    validateRecipeInput(recipe as unknown as Record<string, unknown>);
    const recipeId = assertSafeIdentifier(recipe.id, 'recipeId');
    const res = await this.transport.request<{ item?: unknown; recipe?: RecipeRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/recipes/${encodeURIComponent(recipeId)}`,
      body: recipe,
    });
    return res.data?.recipe ?? unwrapSinglePayload<RecipeRecord>(res.data?.item) ?? recipe;
  }

  async listMealPlans(
    _actorUid: string,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<{ items: MealPlanRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/meal-plans',
      query: {
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    return { items: unwrapItemList<MealPlanRecord>(res.data?.items), nextStartKey: res.data?.nextStartKey };
  }

  async saveMealPlan(_actorUid: string, plan: MealPlanRecord): Promise<MealPlanRecord> {
    validateMealPlanInput(plan as unknown as Record<string, unknown>);
    const weekStart = assertSafeIdentifier(plan.weekStart, 'weekStart');
    const res = await this.transport.request<{ item?: unknown; mealPlan?: MealPlanRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/meal-plans/${encodeURIComponent(weekStart)}`,
      body: plan,
    });
    return res.data?.mealPlan ?? unwrapSinglePayload<MealPlanRecord>(res.data?.item) ?? plan;
  }

  async listGroceries(
    _actorUid: string,
    options: { status?: string; limit?: number; startKey?: string } = {}
  ): Promise<{ items: GroceryItemRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/groceries',
      query: {
        status: options.status,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    return { items: unwrapItemList<GroceryItemRecord>(res.data?.items), nextStartKey: res.data?.nextStartKey };
  }

  /**
   * Synchronizes grocery items in Catalyst <=25 item batches.
   * Multi-batch synchronization is EXPLICITLY non-atomic across HTTP calls:
   * - If batch 0 succeeds and a later batch fails, throws `PartialBatchSyncError` with
   *   `persistedCount`, `completedBatches`, and `remainingItems` so callers can retry
   *   idempotently via `resumeGrocerySyncBatch` without erasing committed batches or duplicating items.
   */
  async syncGroceries(
    _actorUid: string,
    items: GroceryItemRecord[],
    options: { replaceExisting?: boolean; syncId?: string } = {}
  ): Promise<{ groceries: GroceryItemRecord[]; batchCalls: number; atomic: boolean }> {
    for (const item of items) {
      assertSafeIdentifier(item.id, 'grocery.id');
      validateGroceryInput(item as unknown as Record<string, unknown>);
    }

    const syncId =
      options.syncId ?? `sync_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const maxBatch = CATALYST_BUDGET_LIMITS.MAX_BATCH_WRITE_ITEMS;
    const chunks: GroceryItemRecord[][] = [];
    for (let i = 0; i < items.length; i += maxBatch) {
      chunks.push(items.slice(i, i + maxBatch));
    }
    if (chunks.length === 0) {
      chunks.push([]);
    }

    const replaceFirstBatch = options.replaceExisting !== false;
    let completedBatches = 0;
    let persistedCount = 0;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      try {
        await this.transport.request({
          method: 'PUT',
          path: '/api/v1/athlete/groceries/sync',
          idempotent: true,
          body: {
            items: chunk,
            replaceExisting: i === 0 ? replaceFirstBatch : false,
            batchIndex: i,
            totalBatches: chunks.length,
            syncId,
          },
        });
        completedBatches++;
        persistedCount += chunk.length;
      } catch (err) {
        const cause =
          err instanceof CleanSlateRepositoryError
            ? err
            : new CleanSlateRepositoryError(
                'NETWORK_ERROR',
                err instanceof Error ? err.message : 'Fallo en lote de compras',
                503,
                { origin: 'client_synthetic' }
              );
        if (completedBatches > 0) {
          throw new PartialBatchSyncError({
            syncId,
            totalBatches: chunks.length,
            completedBatches,
            failedBatchIndex: i,
            persistedCount,
            remainingItems: chunks.slice(i).flat(),
            cause,
          });
        }
        throw cause;
      }
    }

    return {
      groceries: items,
      batchCalls: completedBatches,
      atomic: completedBatches <= 1 && replaceFirstBatch,
    };
  }

  /**
   * Resumes a failed multi-batch grocery sync without wiping previously committed batches.
   * Uses `replaceExisting: false` so chunks are idempotently rewritten by `GROCERY#<id>`.
   */
  async resumeGrocerySyncBatch(
    actorUid: string,
    remainingItems: GroceryItemRecord[],
    syncId: string
  ): Promise<{ groceries: GroceryItemRecord[]; batchCalls: number; atomic: boolean }> {
    return this.syncGroceries(actorUid, remainingItems, {
      replaceExisting: false,
      syncId,
    });
  }

  async listWorkoutRoutines(
    _actorUid: string,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<{ items: WorkoutRoutineRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; routines?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/routines',
      query: {
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    const rawList = res.data?.items ?? res.data?.routines;
    const normalized = unwrapItemList<WorkoutRoutineRecord>(rawList).map(r => {
      const activeFlag = Boolean(r.isActive ?? r.isDefault);
      return { ...r, isActive: activeFlag, isDefault: activeFlag };
    });
    return {
      items: normalized,
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async createWorkoutRoutine(
    _actorUid: string,
    routine: Omit<WorkoutRoutineRecord, 'id' | 'updatedAt'> & { id?: string; updatedAt?: string }
  ): Promise<WorkoutRoutineRecord> {
    validateWorkoutRoutineInput(routine as unknown as Record<string, unknown>);
    if (routine.id !== undefined) {
      assertSafeIdentifier(routine.id, 'routine.id');
    }
    const res = await this.transport.request<{ item?: unknown; routine?: WorkoutRoutineRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/routines',
      body: routine,
    });
    const unwrapped = res.data?.routine ?? unwrapSinglePayload<WorkoutRoutineRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_ROUTINE_RESPONSE',
        'POST /api/v1/athlete/routines no devolvió la rutina creada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    const activeFlag = Boolean(unwrapped.isActive ?? unwrapped.isDefault);
    return { ...unwrapped, isActive: activeFlag, isDefault: activeFlag };
  }

  async saveWorkoutRoutine(
    _actorUid: string,
    routine: WorkoutRoutineRecord
  ): Promise<WorkoutRoutineRecord> {
    validateWorkoutRoutineInput(routine as unknown as Record<string, unknown>);
    const routineId = assertSafeIdentifier(routine.id, 'routineId');
    const res = await this.transport.request<{ item?: unknown; routine?: WorkoutRoutineRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/routines/${encodeURIComponent(routineId)}`,
      body: routine,
    });
    const unwrapped = res.data?.routine ?? unwrapSinglePayload<WorkoutRoutineRecord>(res.data?.item) ?? routine;
    const activeFlag = Boolean(unwrapped.isActive ?? unwrapped.isDefault);
    return { ...unwrapped, isActive: activeFlag, isDefault: activeFlag };
  }

  async deleteWorkoutRoutine(_actorUid: string, routineId: string): Promise<void> {
    const safeId = assertSafeIdentifier(routineId, 'routineId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/routines/${encodeURIComponent(safeId)}`,
    });
  }

  async listMesocycles(
    _actorUid: string,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<{ items: MesocycleRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; mesocycles?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/mesocycles',
      query: {
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 50),
        startKey: options.startKey,
      },
    });
    const sourceList = Array.isArray(res.data?.items) ? res.data.items : res.data?.mesocycles;
    return {
      items: unwrapItemList<MesocycleRecord>(sourceList),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async createMesocycle(
    _actorUid: string,
    mesocycle: Omit<MesocycleRecord, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: string;
      updatedAt?: string;
    }
  ): Promise<MesocycleRecord> {
    validateMesocycleInput(mesocycle as unknown as Record<string, unknown>);
    if (mesocycle.id !== undefined) {
      assertSafeIdentifier(mesocycle.id, 'mesocycle.id');
    }
    const res = await this.transport.request<{ item?: unknown; mesocycle?: MesocycleRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/mesocycles',
      body: mesocycle,
    });
    const unwrapped = res.data?.mesocycle ?? unwrapSinglePayload<MesocycleRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_MESOCYCLE_RESPONSE',
        'POST /api/v1/athlete/mesocycles no devolvió el mesociclo creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async saveMesocycle(
    _actorUid: string,
    mesocycle: MesocycleRecord
  ): Promise<MesocycleRecord> {
    validateMesocycleInput(mesocycle as unknown as Record<string, unknown>);
    const mesocycleId = assertSafeIdentifier(mesocycle.id, 'mesocycleId');
    const res = await this.transport.request<{ item?: unknown; mesocycle?: MesocycleRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/mesocycles/${encodeURIComponent(mesocycleId)}`,
      body: mesocycle,
    });
    const unwrapped =
      res.data?.mesocycle ?? unwrapSinglePayload<MesocycleRecord>(res.data?.item) ?? mesocycle;
    return unwrapped;
  }

  async deleteMesocycle(_actorUid: string, mesocycleId: string): Promise<void> {
    const safeId = assertSafeIdentifier(mesocycleId, 'mesocycleId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/mesocycles/${encodeURIComponent(safeId)}`,
    });
  }

  async activateWorkoutRoutine(
    _actorUid: string,
    routineId: string
  ): Promise<{ routine: WorkoutRoutineRecord; routines: WorkoutRoutineRecord[] }> {
    const safeId = assertSafeIdentifier(routineId, 'routineId');
    const res = await this.transport.request<{ routine?: unknown; routines?: unknown[] }>({
      method: 'PATCH',
      path: `/api/v1/athlete/routines/${encodeURIComponent(safeId)}/activate`,
      body: {},
    });
    const routines = unwrapItemList<WorkoutRoutineRecord>(res.data?.routines).map(r => {
      const activeFlag = Boolean(r.isActive ?? r.isDefault);
      return { ...r, isActive: activeFlag, isDefault: activeFlag };
    });
    const activeRaw = unwrapSinglePayload<WorkoutRoutineRecord>(res.data?.routine);
    const routine =
      activeRaw ??
      routines.find(r => r.id === safeId) ??
      routines.find(r => r.isActive || r.isDefault);
    if (!routine) {
      throw new CleanSlateRepositoryError(
        'INVALID_ROUTINE_RESPONSE',
        `PATCH /api/v1/athlete/routines/${safeId}/activate no devolvió la rutina activada.`,
        502,
        { origin: 'client_synthetic' }
      );
    }
    const activeFlag = Boolean(routine.isActive ?? routine.isDefault);
    return {
      routine: { ...routine, isActive: activeFlag, isDefault: activeFlag },
      routines,
    };
  }

  async listExecutedWorkouts(
    _actorUid: string,
    options: {
      startDate?: string;
      endDate?: string;
      status?: 'in_progress' | 'completed' | 'abandoned';
      limit?: number;
      startKey?: string;
    } = {}
  ): Promise<{ items: ExecutedWorkoutRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/workouts',
      query: {
        startDate: options.startDate,
        endDate: options.endDate,
        status: options.status,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 50),
        startKey: options.startKey,
      },
    });
    return {
      items: unwrapItemList<ExecutedWorkoutRecord>(res.data?.items),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async getExecutedWorkoutDetail(
    _actorUid: string,
    workoutId: string
  ): Promise<{ workout: ExecutedWorkoutRecord; sets: WorkoutSetRecord[] }> {
    const safeId = assertSafeIdentifier(workoutId, 'workoutId');
    const res = await this.transport.request<{
      workout?: unknown;
      sets?: unknown[];
    }>({
      method: 'GET',
      path: `/api/v1/athlete/workouts/${encodeURIComponent(safeId)}`,
    });
    const workout = unwrapSinglePayload<ExecutedWorkoutRecord>(res.data?.workout);
    if (!workout) {
      throw new CleanSlateRepositoryError(
        'INVALID_WORKOUT_DETAIL_RESPONSE',
        `GET /api/v1/athlete/workouts/${safeId} no devolvió el entrenamiento solicitado.`,
        502,
        { origin: 'client_synthetic' }
      );
    }
    return {
      workout,
      sets: unwrapItemList<WorkoutSetRecord>(res.data?.sets),
    };
  }

  async startExecutedWorkout(
    _actorUid: string,
    input: {
      id?: string;
      routineId?: string;
      routineName: string;
      routineDayId?: string;
      routineDayName: string;
      exercisesSnapshot: ExecutedWorkoutRecord['exercisesSnapshot'];
      startedAt?: string;
    }
  ): Promise<ExecutedWorkoutRecord> {
    if (input.id !== undefined) {
      assertSafeIdentifier(input.id, 'workout.id');
    }
    const startedAt = input.startedAt ?? new Date().toISOString();
    const sanitizedSnapshot = (input.exercisesSnapshot || []).map((ex: any) => ({
      ...ex,
      restSeconds: sanitizeNumber(ex.restSeconds, 120, { min: 10, max: 600, integer: true }),
      sets: (ex.sets || []).map((s: any, idx: number) => ({
        ...s,
        setNumber: sanitizeNumber(s.setNumber, idx + 1, { min: 1, max: 200, integer: true }),
        weightKg: sanitizeNumber(s.weightKg, 0, { min: 0, max: 1000, roundTo: 2 }),
        reps: sanitizeNumber(s.reps, 0, { min: 0, max: 1000, integer: true }),
        rir: sanitizeNumber(s.rir, 2, { min: 0, max: 10, roundTo: 1 }),
        estimated1RM: sanitizeNumber(s.estimated1RM, 0, { min: 0, max: 2000, roundTo: 1 }),
      })),
    }));
    const res = await this.transport.request<{ item?: unknown; workout?: ExecutedWorkoutRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/workouts/start',
      body: {
        ...input,
        exercisesSnapshot: sanitizedSnapshot,
        status: 'in_progress',
        startedAt,
      },
      idempotent: true,
      maxRetries: 2,
      retryDelaysMs: [1500, 3000],
    });
    const unwrapped = res.data?.workout ?? unwrapSinglePayload<ExecutedWorkoutRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_WORKOUT_RESPONSE',
        'POST /api/v1/athlete/workouts/start no devolvió la sesión iniciada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async logWorkoutSet(
    _actorUid: string,
    input: Omit<WorkoutSetRecord, 'id' | 'estimated1RM' | 'completedAt'> & {
      id?: string;
      workoutStartedAt?: string;
    }
  ): Promise<WorkoutSetRecord> {
    const workoutId = assertSafeIdentifier(input.executedWorkoutId, 'executedWorkoutId');
    const sanitizedSet = {
      ...input,
      executedWorkoutId: workoutId,
      setNumber: sanitizeNumber(input.setNumber, 1, { min: 1, max: 200, integer: true }),
      weightKg: sanitizeNumber(input.weightKg, 0, { min: 0, max: 1000, roundTo: 2 }),
      reps: sanitizeNumber(input.reps, 0, { min: 0, max: 1000, integer: true }),
      rir: sanitizeNumber(input.rir, 2, { min: 0, max: 10, roundTo: 1 }),
    };
    validateWorkoutSetInput(sanitizedSet as unknown as Record<string, unknown>, 'in_progress');
    const res = await this.transport.request<{ item?: unknown; set?: WorkoutSetRecord }>({
      method: 'POST',
      path: `/api/v1/athlete/workouts/${encodeURIComponent(workoutId)}/sets`,
      body: sanitizedSet,
      idempotent: true,
      maxRetries: 2,
      retryDelaysMs: [1500, 3000],
    });
    const unwrapped = res.data?.set ?? unwrapSinglePayload<WorkoutSetRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_WORKOUT_SET_RESPONSE',
        'POST /api/v1/athlete/workouts/:workoutId/sets no devolvió la serie registrada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async completeExecutedWorkout(
    _actorUid: string,
    workoutId: string,
    finalStatus: 'completed' | 'abandoned',
    summary: { durationSeconds: number; sessionRpe?: number; notes?: string; startedAt?: string }
  ): Promise<ExecutedWorkoutRecord> {
    const safeId = assertSafeIdentifier(workoutId, 'workoutId');
    const sanitizedDuration = sanitizeDurationSeconds(summary.durationSeconds, 1, 86400);
    const sanitizedRpe = sanitizeNullableNumber(summary.sessionRpe, { min: 1, max: 10, roundTo: 1 });
    const sanitizedBody: Record<string, unknown> = {
      finalStatus,
      durationSeconds: sanitizedDuration,
      ...(sanitizedRpe !== null ? { sessionRpe: sanitizedRpe } : {}),
      ...(typeof summary.notes === 'string' ? { notes: summary.notes.slice(0, 2000) } : {}),
      ...(typeof summary.startedAt === 'string' && summary.startedAt.trim()
        ? { startedAt: summary.startedAt.trim() }
        : {}),
    };
    const res = await this.transport.request<{ item?: unknown; workout?: ExecutedWorkoutRecord }>({
      method: 'POST',
      path: `/api/v1/athlete/workouts/${encodeURIComponent(safeId)}/complete`,
      body: sanitizedBody,
      idempotent: true,
      maxRetries: 2,
      retryDelaysMs: [1500, 3000],
    });
    const unwrapped = res.data?.workout ?? unwrapSinglePayload<ExecutedWorkoutRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_WORKOUT_COMPLETE_RESPONSE',
        'POST /api/v1/athlete/workouts/:workoutId/complete no devolvió el estado final.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async addCardioSession(
    _actorUid: string,
    session: Omit<CardioSessionRecord, 'id'> & { id?: string }
  ): Promise<CardioSessionRecord> {
    validateCardioInput(session as unknown as Record<string, unknown>);
    if (session.id !== undefined) {
      assertSafeIdentifier(session.id, 'cardio.id');
    }
    const res = await this.transport.request<{ item?: unknown; cardio?: CardioSessionRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/cardio',
      body: session,
    });
    const unwrapped = res.data?.cardio ?? unwrapSinglePayload<CardioSessionRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_CARDIO_RESPONSE',
        'POST /api/v1/athlete/cardio no devolvió la sesión creada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async updateCardioSession(
    _actorUid: string,
    cardioId: string,
    session: Omit<CardioSessionRecord, 'id'> & { id?: string }
  ): Promise<CardioSessionRecord> {
    const safeId = assertSafeIdentifier(cardioId, 'cardioId');
    validateCardioInput(session as unknown as Record<string, unknown>);
    const res = await this.transport.request<{ item?: unknown; cardio?: CardioSessionRecord }>({
      method: 'PUT',
      path: `/api/v1/athlete/cardio/${encodeURIComponent(safeId)}`,
      body: { ...session, id: safeId },
    });
    const unwrapped = res.data?.cardio ?? unwrapSinglePayload<CardioSessionRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_CARDIO_RESPONSE',
        'PUT /api/v1/athlete/cardio/:cardioId no devolvió la sesión actualizada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async createNotification(
    _actorUid: string,
    notification: Omit<NotificationRecord, 'id' | 'createdAt' | 'read'> & { id?: string }
  ): Promise<NotificationRecord> {
    validateNotificationInput(notification as unknown as Record<string, unknown>);
    if (notification.id !== undefined) {
      assertSafeIdentifier(notification.id, 'notification.id');
    }
    const res = await this.transport.request<{ item?: unknown; notification?: NotificationRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/notifications',
      body: notification,
    });
    const unwrapped =
      res.data?.notification ?? unwrapSinglePayload<NotificationRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_NOTIFICATION_RESPONSE',
        'POST /api/v1/athlete/notifications no devolvió la notificación creada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  // ==================== PHASE 4.2.3: 11 RECONCILED ATHLETE ENDPOINTS ====================

  async saveBiometrics(
    _actorUid: string,
    payload: BiometricsPayload,
    options?: { recordHistory?: boolean; logDate?: string; logNotes?: string }
  ): Promise<BiometricsPayload> {
    validateBiometricsInput(payload as unknown as Record<string, unknown>);
    const body: Record<string, unknown> = {
      ...payload,
      ...(options?.recordHistory !== undefined ? { recordHistory: options.recordHistory } : {}),
      ...(options?.logDate ? { logDate: options.logDate } : {}),
      ...(options?.logNotes ? { logNotes: options.logNotes } : {}),
    };
    const res = await this.transport.request<{ item?: unknown; biometrics?: BiometricsPayload }>({
      method: 'PUT',
      path: '/api/v1/athlete/biometrics',
      body,
    });
    return res.data?.biometrics ?? unwrapSinglePayload<BiometricsPayload>(res.data?.item) ?? payload;
  }

  async listBiometricLogs(
    _actorUid: string,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<{ items: BiometricLogRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{
      items?: unknown[];
      biometricLogs?: unknown[];
      nextStartKey?: string;
    }>({
      method: 'GET',
      path: '/api/v1/athlete/biometric-logs',
      query: {
        startDate: options.startDate,
        endDate: options.endDate,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 100),
        startKey: options.startKey,
      },
    });
    const rawList = res.data?.items ?? res.data?.biometricLogs;
    return {
      items: unwrapItemList<BiometricLogRecord>(rawList),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async addBiometricLog(
    _actorUid: string,
    input: { date?: string; weightKg: number; bodyFatPct?: number; heightCm?: number; notes?: string; id?: string }
  ): Promise<BiometricLogRecord> {
    if (input.id !== undefined) {
      assertSafeIdentifier(input.id, 'biometricLog.id');
    }
    validateBiometricLogInput(input as unknown as Record<string, unknown>);
    const res = await this.transport.request<{ item?: unknown; biometricLog?: BiometricLogRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/biometric-logs',
      body: input,
    });
    const unwrapped =
      res.data?.biometricLog ?? unwrapSinglePayload<BiometricLogRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_BIOMETRIC_LOG_RESPONSE',
        'POST /api/v1/athlete/biometric-logs no devolvió el registro biométrico creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async savePreferences(_actorUid: string, payload: PreferencesPayload): Promise<PreferencesPayload> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new CleanSlateRepositoryError(
        'INVALID_PREFERENCES',
        'El objeto de preferencias es inválido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    const res = await this.transport.request<{ item?: unknown; preferences?: PreferencesPayload }>({
      method: 'PUT',
      path: '/api/v1/athlete/preferences',
      body: payload,
    });
    return res.data?.preferences ?? unwrapSinglePayload<PreferencesPayload>(res.data?.item) ?? payload;
  }

  async deleteMeal(_actorUid: string, mealId: string): Promise<void> {
    const safeId = assertSafeIdentifier(mealId, 'mealId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/meals/${encodeURIComponent(safeId)}`,
    });
  }

  async deleteRecipe(_actorUid: string, recipeId: string): Promise<void> {
    const safeId = assertSafeIdentifier(recipeId, 'recipeId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/recipes/${encodeURIComponent(safeId)}`,
    });
  }

  async toggleGroceryStatus(
    _actorUid: string,
    groceryId: string,
    patch: Partial<
      Pick<
        GroceryItemRecord,
        'status' | 'name' | 'quantity' | 'calculatedQuantity' | 'unit' | 'department' | 'notes' | 'isCustomized'
      >
    > = {}
  ): Promise<GroceryItemRecord> {
    const safeId = assertSafeIdentifier(groceryId, 'groceryId');
    const res = await this.transport.request<{ item?: unknown; grocery?: GroceryItemRecord }>({
      method: 'PATCH',
      path: `/api/v1/athlete/groceries/${encodeURIComponent(safeId)}`,
      body: patch,
    });
    const unwrapped = res.data?.grocery ?? unwrapSinglePayload<GroceryItemRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_GROCERY_RESPONSE',
        'PATCH /api/v1/athlete/groceries/:groceryId no devolvió el artículo actualizado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async addManualGrocery(
    _actorUid: string,
    item: Omit<GroceryItemRecord, 'id'> & { id?: string }
  ): Promise<GroceryItemRecord> {
    validateGroceryInput(item as unknown as Record<string, unknown>);
    if (item.id !== undefined) {
      assertSafeIdentifier(item.id, 'grocery.id');
    }
    const res = await this.transport.request<{ item?: unknown; grocery?: GroceryItemRecord }>({
      method: 'POST',
      path: '/api/v1/athlete/groceries',
      body: item,
    });
    const unwrapped = res.data?.grocery ?? unwrapSinglePayload<GroceryItemRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_GROCERY_RESPONSE',
        'POST /api/v1/athlete/groceries no devolvió el artículo creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async deleteGrocery(_actorUid: string, groceryId: string): Promise<void> {
    const safeId = assertSafeIdentifier(groceryId, 'groceryId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/groceries/${encodeURIComponent(safeId)}`,
    });
  }

  async clearCompletedGroceries(_actorUid: string): Promise<{ deletedCount: number; batchCalls: number }> {
    const res = await this.transport.request<{ deletedCount?: number; batchCalls?: number }>({
      method: 'DELETE',
      path: '/api/v1/athlete/groceries/completed',
    });
    return {
      deletedCount: res.data?.deletedCount ?? 0,
      batchCalls: res.data?.batchCalls ?? 0,
    };
  }

  async setDefaultRoutine(actorUid: string, routineId: string): Promise<WorkoutRoutineRecord[]> {
    const res = await this.activateWorkoutRoutine(actorUid, routineId);
    return res.routines;
  }

  async listCardioSessions(
    _actorUid: string,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<{ items: CardioSessionRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/cardio',
      query: {
        startDate: options.startDate,
        endDate: options.endDate,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 50),
        startKey: options.startKey,
      },
    });
    return {
      items: unwrapItemList<CardioSessionRecord>(res.data?.items),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async deleteCardioSession(_actorUid: string, cardioId: string): Promise<void> {
    const safeId = assertSafeIdentifier(cardioId, 'cardioId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/cardio/${encodeURIComponent(safeId)}`,
    });
  }

  async deleteExecutedWorkout(_actorUid: string, workoutId: string): Promise<void> {
    const safeId = assertSafeIdentifier(workoutId, 'workoutId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/workouts/executed/${encodeURIComponent(safeId)}`,
    });
  }

  async listNotifications(
    _actorUid: string,
    options: { unreadOnly?: boolean; limit?: number; startKey?: string } = {}
  ): Promise<{ items: NotificationRecord[]; nextStartKey?: string }> {
    const res = await this.transport.request<{ items?: unknown[]; nextStartKey?: string }>({
      method: 'GET',
      path: '/api/v1/athlete/notifications',
      query: {
        unreadOnly: options.unreadOnly ? 'true' : undefined,
        limit: Math.min(CATALYST_BUDGET_LIMITS.MAX_QUERY_READ_ITEMS, options.limit ?? 50),
        startKey: options.startKey,
      },
    });
    return {
      items: unwrapItemList<NotificationRecord>(res.data?.items),
      nextStartKey: res.data?.nextStartKey,
    };
  }

  async markNotificationRead(
    _actorUid: string,
    notificationId: string,
    read = true
  ): Promise<NotificationRecord> {
    const safeId = assertSafeIdentifier(notificationId, 'notificationId');
    const res = await this.transport.request<{ item?: unknown; notification?: NotificationRecord }>({
      method: 'PATCH',
      path: `/api/v1/athlete/notifications/${encodeURIComponent(safeId)}/read`,
      body: { read },
    });
    const unwrapped =
      res.data?.notification ?? unwrapSinglePayload<NotificationRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_NOTIFICATION_RESPONSE',
        'PATCH /api/v1/athlete/notifications/:notificationId/read no devolvió la notificación actualizada.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return unwrapped;
  }

  async markAllNotificationsRead(_actorUid: string): Promise<NotificationRecord[]> {
    const res = await this.transport.request<{ notifications?: unknown[] }>({
      method: 'POST',
      path: '/api/v1/athlete/notifications/read-all',
      body: {},
    });
    return unwrapItemList<NotificationRecord>(res.data?.notifications);
  }

  async deleteNotification(_actorUid: string, notificationId: string): Promise<void> {
    const safeId = assertSafeIdentifier(notificationId, 'notificationId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/notifications/${encodeURIComponent(safeId)}`,
    });
  }

  async parseMealWithAi(description: string, mealMoment?: string): Promise<AiParseMealResult> {
    const cleanDescription = description.trim();
    if (cleanDescription.length < 3 || cleanDescription.length > 1000) {
      throw new CleanSlateRepositoryError(
        'INVALID_MEAL_DESCRIPTION',
        'Describe lo que comiste usando entre 3 y 1000 caracteres.',
        400,
        { origin: 'client_synthetic' }
      );
    }

    const res = await this.transport.request<{
      items?: AiParseMealResult['items'];
      summary?: string;
    }>({
      method: 'POST',
      path: '/api/v1/ai/parse-meal',
      body: {
        description: cleanDescription,
        ...(mealMoment ? { mealMoment } : {}),
      },
      maxRetries: 0,
    });

    if (!Array.isArray(res.data?.items) || res.data.items.length === 0) {
      throw new CleanSlateRepositoryError(
        'INVALID_AI_MEAL_RESPONSE',
        'El asistente IA no devolvió alimentos estructurados.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      items: res.data.items,
      summary: res.data.summary ?? '',
    };
  }

  async generateWeeklyCoachWithAi(
    options: { forceRefresh?: boolean; windowDays?: 14 | 28 } = {}
  ): Promise<AiWeeklyCoachResult> {
    const res = await this.transport.request<Partial<AiWeeklyCoachResult>>({
      method: 'POST',
      path: '/api/v1/ai/weekly-coach',
      body: {
        ...(options.forceRefresh ? { forceRefresh: true } : {}),
        ...(options.windowDays ? { windowDays: options.windowDays } : {}),
      },
      maxRetries: 0,
    });

    if (!res.data?.headline || !Array.isArray(res.data?.strengths)) {
      throw new CleanSlateRepositoryError(
        'INVALID_AI_COACH_RESPONSE',
        'El asistente IA no devolvió un diagnóstico válido.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      headline: res.data.headline,
      strengths: res.data.strengths,
      adjustments: Array.isArray(res.data.adjustments) ? res.data.adjustments : [],
      nextWeekFocus: Array.isArray(res.data.nextWeekFocus) ? res.data.nextWeekFocus : [],
      generatedAt: res.data.generatedAt ?? new Date().toISOString(),
      windowStartDate: res.data.windowStartDate ?? '',
      windowEndDate: res.data.windowEndDate ?? '',
      cached: Boolean(res.data.cached),
      hasCached: true,
      metricsSnapshot: res.data.metricsSnapshot,
    };
  }

  async getCachedWeeklyCoachWithAi(windowDays?: 14 | 28): Promise<AiWeeklyCoachResult | null> {
    const res = await this.transport.request<Partial<AiWeeklyCoachResult>>({
      method: 'POST',
      path: '/api/v1/ai/weekly-coach',
      body: {
        cacheOnly: true,
        ...(windowDays ? { windowDays } : {}),
      },
      maxRetries: 0,
    });

    if (!res.data?.hasCached || !res.data?.headline || !Array.isArray(res.data?.strengths)) {
      return null;
    }

    return {
      headline: res.data.headline,
      strengths: res.data.strengths,
      adjustments: Array.isArray(res.data.adjustments) ? res.data.adjustments : [],
      nextWeekFocus: Array.isArray(res.data.nextWeekFocus) ? res.data.nextWeekFocus : [],
      generatedAt: res.data.generatedAt ?? new Date().toISOString(),
      windowStartDate: res.data.windowStartDate ?? '',
      windowEndDate: res.data.windowEndDate ?? '',
      cached: true,
      hasCached: true,
      metricsSnapshot: res.data.metricsSnapshot,
    };
  }

  async generateRoutineWithAi(input: AiGenerateRoutineInput): Promise<AiGeneratedRoutineDraft> {
    const daysPerWeek = Math.round(Number(input.daysPerWeek));
    if (!Number.isFinite(daysPerWeek) || daysPerWeek < 1 || daysPerWeek > 7) {
      throw new CleanSlateRepositoryError(
        'INVALID_DAYS_PER_WEEK',
        'Elige entre 1 y 7 días de entrenamiento por semana.',
        400,
        { origin: 'client_synthetic' }
      );
    }

    const res = await this.transport.request<Partial<AiGeneratedRoutineDraft>>({
      method: 'POST',
      path: '/api/v1/ai/generate-routine',
      body: {
        goal: input.goal,
        daysPerWeek,
        experienceLevel: input.experienceLevel,
        focusNotes: (input.focusNotes || '').trim().slice(0, 1000),
      },
      maxRetries: 0,
    });

    if (!res.data?.name || !Array.isArray(res.data?.days) || res.data.days.length === 0) {
      throw new CleanSlateRepositoryError(
        'INVALID_AI_ROUTINE_RESPONSE',
        'El asistente IA no devolvió una rutina estructurada válida.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      name: res.data.name,
      goal: res.data.goal ?? input.goal,
      frequencyDays: res.data.frequencyDays ?? daysPerWeek,
      description: res.data.description ?? '',
      days: res.data.days,
    };
  }

  async analyzeRoutineCoachWithAi(
    options: { forceRefresh?: boolean; windowDays?: 28 | 42 } = {}
  ): Promise<AiRoutineCoachResult> {
    const res = await this.transport.request<Partial<AiRoutineCoachResult>>({
      method: 'POST',
      path: '/api/v1/ai/routine-coach',
      body: {
        ...(options.forceRefresh ? { forceRefresh: true } : {}),
        ...(options.windowDays ? { windowDays: options.windowDays } : {}),
      },
      maxRetries: 0,
    });

    if (!res.data?.headline || !res.data?.deloadProtocol || !Array.isArray(res.data?.progressionInsights)) {
      throw new CleanSlateRepositoryError(
        'INVALID_AI_ROUTINE_COACH_RESPONSE',
        'El asistente IA no devolvió un análisis de progresión válido.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    return {
      deloadRecommended: Boolean(res.data.deloadRecommended),
      fatigueLevel: res.data.fatigueLevel ?? 'moderado',
      headline: res.data.headline,
      progressionInsights: res.data.progressionInsights,
      deloadProtocol: res.data.deloadProtocol,
      generatedAt: res.data.generatedAt ?? new Date().toISOString(),
      windowStartDate: res.data.windowStartDate ?? '',
      windowEndDate: res.data.windowEndDate ?? '',
      cached: Boolean(res.data.cached),
      hasCached: true,
      metricsSnapshot: res.data.metricsSnapshot,
    };
  }

  async getCachedRoutineCoachWithAi(windowDays?: 28 | 42): Promise<AiRoutineCoachResult | null> {
    const res = await this.transport.request<Partial<AiRoutineCoachResult>>({
      method: 'POST',
      path: '/api/v1/ai/routine-coach',
      body: {
        cacheOnly: true,
        ...(windowDays ? { windowDays } : {}),
      },
      maxRetries: 0,
    });

    if (
      !res.data?.hasCached ||
      !res.data?.headline ||
      !res.data?.deloadProtocol ||
      !Array.isArray(res.data?.progressionInsights)
    ) {
      return null;
    }

    return {
      deloadRecommended: Boolean(res.data.deloadRecommended),
      fatigueLevel: res.data.fatigueLevel ?? 'moderado',
      headline: res.data.headline,
      progressionInsights: res.data.progressionInsights,
      deloadProtocol: res.data.deloadProtocol,
      generatedAt: res.data.generatedAt ?? new Date().toISOString(),
      windowStartDate: res.data.windowStartDate ?? '',
      windowEndDate: res.data.windowEndDate ?? '',
      cached: true,
      hasCached: true,
      metricsSnapshot: res.data.metricsSnapshot,
    };
  }

  async listHybridFoods(): Promise<{
    globalFoods: HybridFoodRecord[];
    personalFoods: HybridFoodRecord[];
    foods: HybridFoodRecord[];
  }> {
    const res = await this.transport.request<{
      globalFoods?: HybridFoodRecord[];
      personalFoods?: HybridFoodRecord[];
      foods?: HybridFoodRecord[];
    }>({
      method: 'GET',
      path: '/api/v1/foods',
    });

    const globalFoods = Array.isArray(res.data?.globalFoods) ? res.data.globalFoods : [];
    const personalFoods = Array.isArray(res.data?.personalFoods) ? res.data.personalFoods : [];
    const foods = Array.isArray(res.data?.foods)
      ? res.data.foods
      : [...personalFoods, ...globalFoods];

    return { globalFoods, personalFoods, foods };
  }

  async createPersonalFood(input: HybridFoodInput): Promise<HybridFoodRecord> {
    validateHybridFoodInput(input as unknown as Record<string, unknown>);
    if (input.id !== undefined) {
      assertSafeIdentifier(input.id, 'food.id');
    }
    const res = await this.transport.request<{ food?: HybridFoodRecord; item?: unknown }>({
      method: 'POST',
      path: '/api/v1/athlete/foods',
      body: input,
    });
    const unwrapped = res.data?.food ?? unwrapSinglePayload<HybridFoodRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_FOOD_RESPONSE',
        'POST /api/v1/athlete/foods no devolvió el ingrediente creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return {
      ...unwrapped,
      origin: 'personal',
      sourceLabel: unwrapped.sourceLabel || 'Personal',
    };
  }

  async deletePersonalFood(foodId: string): Promise<void> {
    const safeId = assertSafeIdentifier(foodId, 'foodId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/foods/${encodeURIComponent(safeId)}`,
    });
  }

  async estimateFoodWithAi(name: string): Promise<AiEstimateFoodResult> {
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 160) {
      throw new CleanSlateRepositoryError(
        'INVALID_FOOD_NAME',
        'Escribe el nombre del alimento usando entre 2 y 160 caracteres.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    const res = await this.transport.request<Partial<AiEstimateFoodResult>>({
      method: 'POST',
      path: '/api/v1/ai/estimate-food',
      body: { name: cleanName },
      maxRetries: 0,
    });
    if (
      !res.data?.name ||
      !res.data?.category ||
      typeof res.data.caloriesPer100g !== 'number'
    ) {
      throw new CleanSlateRepositoryError(
        'INVALID_AI_FOOD_RESPONSE',
        'El asistente IA no devolvió valores nutricionales válidos.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return {
      name: res.data.name,
      category: res.data.category,
      caloriesPer100g: res.data.caloriesPer100g,
      proteinPer100g: Number(res.data.proteinPer100g ?? 0),
      carbsPer100g: Number(res.data.carbsPer100g ?? 0),
      fatsPer100g: Number(res.data.fatsPer100g ?? 0),
    };
  }

  async listHybridExercises(): Promise<{
    globalExercises: HybridExerciseRecord[];
    personalExercises: HybridExerciseRecord[];
    exercises: HybridExerciseRecord[];
  }> {
    const res = await this.transport.request<{
      globalExercises?: HybridExerciseRecord[];
      personalExercises?: HybridExerciseRecord[];
      exercises?: HybridExerciseRecord[];
    }>({
      method: 'GET',
      path: '/api/v1/exercises',
    });

    const globalExercises = Array.isArray(res.data?.globalExercises) ? res.data.globalExercises : [];
    const personalExercises = Array.isArray(res.data?.personalExercises) ? res.data.personalExercises : [];
    const exercises = Array.isArray(res.data?.exercises)
      ? res.data.exercises
      : [...personalExercises, ...globalExercises];

    return { globalExercises, personalExercises, exercises };
  }

  async createPersonalExercise(input: HybridExerciseInput): Promise<HybridExerciseRecord> {
    validateHybridExerciseInput(input as unknown as Record<string, unknown>);
    if (input.id !== undefined && input.id.trim() !== '') {
      assertSafeIdentifier(input.id, 'exercise.id');
    }
    const res = await this.transport.request<{ exercise?: HybridExerciseRecord; item?: unknown }>({
      method: 'POST',
      path: '/api/v1/athlete/exercises',
      body: input,
    });
    const unwrapped = res.data?.exercise ?? unwrapSinglePayload<HybridExerciseRecord>(res.data?.item);
    if (!unwrapped) {
      throw new CleanSlateRepositoryError(
        'INVALID_EXERCISE_RESPONSE',
        'POST /api/v1/athlete/exercises no devolvió el ejercicio creado.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return {
      ...unwrapped,
      scope: 'personal',
    };
  }

  async deletePersonalExercise(exerciseId: string): Promise<void> {
    const safeId = assertSafeIdentifier(exerciseId, 'exerciseId');
    await this.transport.request<{ deleted?: boolean }>({
      method: 'DELETE',
      path: `/api/v1/athlete/exercises/${encodeURIComponent(safeId)}`,
    });
  }
}
