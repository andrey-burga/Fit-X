/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Phase 4.0.1 Athlete Data Service
 *
 * Updated for Phase 4.0.1 Audit:
 * - Uses PK-only key `{ pk }` for `Users` (removed redundant `PROFILE` sort key).
 * - Uses `queryTable` with cursor pagination (`startKey`, max 100 items per page) to
 *   stay strictly inside Catalyst NoSQL's 100-item read cap and Advanced I/O 30s timeout.
 * - Covers all 11 athlete subcollections (including cardioSessions and notifications).
 */

import crypto from 'node:crypto';
import {
  CATALYST_PLATFORM_LIMITS,
  KeyBuilders,
  type AuthoritativeActor,
  type UserAccountItem,
  type UserDataEntityType,
  type UserDataItem,
} from '../types/cleanSlate.js';
import type { ICleanSlateNoSQLAdapter, QueryPageResult } from '../nosql/cleanSlateEngine.js';
import {
  assertExecutedWorkoutMutable,
  DomainValidationError,
  normalizeMealLogInput,
  validateBiometricLogPayload,
  validateBiometricsPayload,
  validateCardioPayload,
  validateDailyLogPayload,
  validateExerciseCatalogPayload,
  validateExecutedWorkoutCreate,
  validateFoodCatalogPayload,
  validateGroceryPayload,
  validateGroceryStatusPatch,
  validateMealLogPayload,
  validateMealPlanPayload,
  validateMesocyclePayload,
  validateNotificationPayload,
  validateNotificationReadPatch,
  validateOnboardingPayload,
  validatePreferencesPayload,
  validateProfileSelfUpdate,
  validateRecipePayload,
  validateSafeIdentifier,
  validateWorkoutCompleteSummary,
  validateWorkoutRoutinePayload,
  validateWorkoutSetPayload,
} from '../validators/domainValidators.js';

export interface HydratedDashboardSnapshot {
  profile: UserAccountItem;
  biometrics: Record<string, unknown> | null;
  biometricLogs: UserDataItem[];
  preferences: Record<string, unknown> | null;
  groceries: UserDataItem[];
  mealLogs: UserDataItem[];
  dailyLogs: UserDataItem[];
  recipes: UserDataItem[];
  mealPlans: UserDataItem[];
  workoutRoutines: UserDataItem[];
  mesocycles: UserDataItem[];
  executedWorkouts: UserDataItem[];
  workoutSets: UserDataItem[];
  cardioSessions: UserDataItem[];
  notifications: UserDataItem[];
  hasMorePages: boolean;
  nextCursor?: string;
}

function clampQueryLimit(limit?: number): number {
  const raw = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 50;
  return Math.min(Math.max(1, raw), CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS);
}

function normalizeAndEnrichBiometrics(payload: Record<string, unknown>): Record<string, unknown> {
  const weightKg = Number(payload.weightKg);
  const heightCm = Number(payload.heightCm);
  const age = Number(payload.age);
  const palFactor = Number(payload.palFactor);
  const targetDeltaKcal =
    typeof payload.targetDeltaKcal === 'number' && Number.isFinite(payload.targetDeltaKcal)
      ? payload.targetDeltaKcal
      : 0;
  const proteinPerKg =
    typeof payload.proteinPerKg === 'number' && Number.isFinite(payload.proteinPerKg)
      ? payload.proteinPerKg
      : 2.0;
  const fatPerKg =
    typeof payload.fatPerKg === 'number' && Number.isFinite(payload.fatPerKg)
      ? payload.fatPerKg
      : 0.9;

  const bmr =
    typeof payload.bmr === 'number' && Number.isFinite(payload.bmr)
      ? payload.bmr
      : Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + 5);
  const tdee =
    typeof payload.tdee === 'number' && Number.isFinite(payload.tdee)
      ? payload.tdee
      : Math.round(bmr * palFactor);

  const hasExplicitMacros =
    typeof payload.targetCalories === 'number' &&
    Number.isFinite(payload.targetCalories) &&
    typeof payload.targetProteinG === 'number' &&
    Number.isFinite(payload.targetProteinG) &&
    typeof payload.targetFatG === 'number' &&
    Number.isFinite(payload.targetFatG) &&
    typeof payload.targetCarbsG === 'number' &&
    Number.isFinite(payload.targetCarbsG);

  const normalizedDayTypeAdjustments = (() => {
    const raw = payload.dayTypeMacroAdjustments;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const obj = raw as Record<string, any>;
    const clamp = (val: unknown, min: number, max: number, fallback: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    return {
      strength: {
        carbsDeltaG: clamp(obj.strength?.carbsDeltaG, -300, 400, 30),
        fatsDeltaG: clamp(obj.strength?.fatsDeltaG, -100, 150, 0),
      },
      longRun: {
        carbsDeltaG: clamp(obj.longRun?.carbsDeltaG, -300, 400, 90),
        fatsDeltaG: clamp(obj.longRun?.fatsDeltaG, -100, 150, 0),
      },
    };
  })();

  if (hasExplicitMacros) {
    return {
      ...payload,
      targetDeltaKcal,
      proteinPerKg,
      fatPerKg,
      bmr,
      tdee,
      ...(normalizedDayTypeAdjustments ? { dayTypeMacroAdjustments: normalizedDayTypeAdjustments } : {}),
    };
  }

  const targetCalories =
    typeof payload.targetCalories === 'number' && Number.isFinite(payload.targetCalories)
      ? Math.round(payload.targetCalories)
      : Math.max(1200, Math.round(tdee + targetDeltaKcal));
  const targetProteinG = Math.max(0, Math.round(weightKg * proteinPerKg));
  let targetFatG = Math.max(0, Math.round(weightKg * fatPerKg));

  // Diophantine reconciliation: align (targetCalories - targetFatG * 9 - targetProteinG * 4) to multiple of 4
  const residual = targetCalories - targetProteinG * 4 - targetFatG * 9;
  const mod4 = ((residual % 4) + 4) % 4;
  if (mod4 !== 0) {
    // Because 9 ≡ 1 (mod 4), subtracting `mod4` from targetFatG leaves remainder ≡ 0 (mod 4)
    const adjustFat = targetFatG >= mod4 ? -mod4 : 4 - mod4;
    targetFatG = Math.max(0, targetFatG + adjustFat);
  }
  const targetCarbsG = Math.max(0, Math.floor((targetCalories - targetProteinG * 4 - targetFatG * 9) / 4));
  const reconciledCalories = targetProteinG * 4 + targetCarbsG * 4 + targetFatG * 9;

  return {
    ...payload,
    targetDeltaKcal,
    proteinPerKg,
    fatPerKg,
    bmr,
    tdee,
    targetCalories: reconciledCalories,
    targetProteinG,
    targetFatG,
    targetCarbsG,
    ...(normalizedDayTypeAdjustments ? { dayTypeMacroAdjustments: normalizedDayTypeAdjustments } : {}),
  };
}

export class AthleteDataService {
  constructor(private db: ICleanSlateNoSQLAdapter) {}

  getDb(): ICleanSlateNoSQLAdapter {
    return this.db;
  }

  private async findExecutedWorkoutById(
    pk: string,
    workoutId: string,
    startedAtHint?: string
  ): Promise<UserDataItem | null> {
    if (startedAtHint && startedAtHint.trim()) {
      const sk = KeyBuilders.executedWorkoutSk(startedAtHint.trim(), workoutId);
      const exact = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
      if (exact) return exact;
    }
    let cursor: string | undefined;
    do {
      const page = await this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyPrefix: 'WORKOUT#',
        limit: CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
        startKey: cursor,
        consistent_read: true,
      });
      const match = page.items.find(item => item.entityId === workoutId);
      if (match) return match;
      cursor = page.nextStartKey;
    } while (cursor);
    return null;
  }

  private async queryAllBySortPrefix(pk: string, sortKeyPrefix: string): Promise<UserDataItem[]> {
    const collected: UserDataItem[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyPrefix,
        limit: CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
        startKey: cursor,
        consistent_read: true,
      });
      collected.push(...page.items);
      cursor = page.nextStartKey;
    } while (cursor);
    return collected;
  }

  /**
   * Hydrates athlete workspace using paginated `queryTable` (<= 100 items per page)
   * to respect Catalyst NoSQL read limits and Advanced I/O 30s budget.
   */
  async hydrateAthleteWorkspace(
    actor: AuthoritativeActor,
    options: { cursor?: string; maxPages?: number } = {}
  ): Promise<HydratedDashboardSnapshot> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const profile = await this.db.fetchItem<UserAccountItem>('Users', { pk }, { consistent_read: true });

    if (!profile) {
      throw new DomainValidationError('PROFILE_NOT_FOUND', 'User profile not found.', 400);
    }

    const collected: UserDataItem[] = [];
    let cursor = options.cursor;
    const maxPages = Math.min(Math.max(1, options.maxPages ?? 5), 10);
    let pagesFetched = 0;

    do {
      const page = await this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        limit: CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
        startKey: cursor,
        consistent_read: true,
      });
      collected.push(...page.items);
      cursor = page.nextStartKey;
      pagesFetched++;
    } while (cursor && pagesFetched < maxPages);

    const byType = (type: UserDataEntityType) => collected.filter(i => i.entityType === type);
    const routineItems = collected
      .filter(i => i.entityType === 'training_routine' || i.entityType === 'WORKOUT_ROUTINE')
      .map(item => this.normalizeRoutineItem(item));

    const biometricLogs = byType('biometric_log').sort((a, b) =>
      String(b.payload?.date || b.createdAt).localeCompare(String(a.payload?.date || a.createdAt))
    );

    const mesocycles = byType('mesocycle')
      .map(item => this.normalizeMesocycleItem(item))
      .sort((a, b) =>
        String(b.payload?.startDate || b.createdAt).localeCompare(
          String(a.payload?.startDate || a.createdAt)
        )
      );

    return {
      profile,
      biometrics: byType('BIOMETRICS')[0]?.payload ?? null,
      biometricLogs,
      preferences: byType('PREFERENCES')[0]?.payload ?? null,
      groceries: byType('GROCERY'),
      mealLogs: byType('MEAL_LOG'),
      dailyLogs: byType('DAILY_LOG'),
      recipes: byType('RECIPE'),
      mealPlans: byType('MEAL_PLAN'),
      workoutRoutines: routineItems,
      mesocycles,
      executedWorkouts: byType('EXECUTED_WORKOUT'),
      workoutSets: byType('WORKOUT_SET'),
      cardioSessions: byType('CARDIO_SESSION'),
      notifications: byType('NOTIFICATION'),
      hasMorePages: Boolean(cursor),
      nextCursor: cursor,
    };
  }

  private normalizeMesocycleItem(item: UserDataItem): UserDataItem {
    const rawPayload = item.payload && typeof item.payload === 'object' ? item.payload : {};
    const id = typeof rawPayload.id === 'string' && rawPayload.id ? rawPayload.id : item.entityId;
    return {
      ...item,
      entityType: 'mesocycle',
      payload: {
        ...rawPayload,
        id,
        isDeloadWeek: Boolean(rawPayload.isDeloadWeek),
      },
    };
  }

  private normalizeRoutineItem(item: UserDataItem): UserDataItem {
    const rawPayload = item.payload && typeof item.payload === 'object' ? item.payload : {};
    const activeFlag = Boolean(rawPayload.isActive ?? rawPayload.isDefault);
    const id = typeof rawPayload.id === 'string' && rawPayload.id ? rawPayload.id : item.entityId;
    return {
      ...item,
      entityType: 'training_routine',
      payload: {
        ...rawPayload,
        id,
        isActive: activeFlag,
        isDefault: activeFlag,
      },
    };
  }

  async updateOwnProfile(
    actor: AuthoritativeActor,
    patch: Record<string, unknown>
  ): Promise<UserAccountItem> {
    validateProfileSelfUpdate(patch);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();

    const safeUpdates: Partial<UserAccountItem> = { updatedAt: nowIso };
    const resolvedDisplayName = patch.displayName ?? patch.name;
    if (resolvedDisplayName !== undefined) safeUpdates.displayName = String(resolvedDisplayName).trim();
    if (patch.avatarUrl !== undefined) safeUpdates.avatarUrl = String(patch.avatarUrl).trim();
    if (patch.location !== undefined) safeUpdates.location = String(patch.location);
    if (patch.goal !== undefined) safeUpdates.goal = String(patch.goal);
    if (patch.profileLabel !== undefined) {
      const label = String(patch.profileLabel);
      if (label === 'Atleta Pro' || label === 'Coach' || label === 'Nutricionista') {
        safeUpdates.profileLabel = label;
      }
    }
    if (typeof patch.onboardingStep === 'number') safeUpdates.onboardingStep = patch.onboardingStep;

    const res = await this.db.updateItem<UserAccountItem>(
      'Users',
      { pk },
      safeUpdates,
      { type: 'attribute_exists', attr: 'pk' }
    );
    if (!res.updated || !res.item) {
      throw new DomainValidationError('PROFILE_UPDATE_FAILED', 'Profile does not exist.', 400);
    }
    return res.item;
  }

  async completeOnboarding(
    actor: AuthoritativeActor,
    input: {
      displayName: string;
      goal: string;
      biometrics: Record<string, unknown>;
      preferences: Record<string, unknown>;
    }
  ): Promise<{
    completed: boolean;
    profile?: UserAccountItem;
    biometrics: Record<string, unknown>;
    preferences: Record<string, unknown>;
  }> {
    const resolvedDisplayName = String(input.displayName ?? (input as any).name ?? '').trim();
    validateOnboardingPayload({
      ...input,
      displayName: resolvedDisplayName,
    } as unknown as Record<string, unknown>);
    validateBiometricsPayload(input.biometrics);
    validatePreferencesPayload(input.preferences);

    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();
    const enrichedBiometrics = normalizeAndEnrichBiometrics(input.biometrics);

    const bioItem: UserDataItem = {
      pk,
      sk: KeyBuilders.biometricsSk(),
      uid: actor.catalystUserId,
      entityType: 'BIOMETRICS',
      entityId: 'current',
      entityDateKey: `BIOMETRICS#${nowIso}#current`,
      payload: enrichedBiometrics,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    const prefPayload = { ...input.preferences, onboardingCompleted: true };
    const prefItem: UserDataItem = {
      pk,
      sk: KeyBuilders.preferencesSk(),
      uid: actor.catalystUserId,
      entityType: 'PREFERENCES',
      entityId: 'settings',
      entityDateKey: `PREFERENCES#${nowIso}#settings`,
      payload: prefPayload,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertBatch('UserData', [bioItem, prefItem]);

    const userUpd = await this.db.updateItem<UserAccountItem>(
      'Users',
      { pk },
      {
        displayName: resolvedDisplayName,
        goal: input.goal,
        onboardingCompleted: true,
        onboardingStep: 6,
        updatedAt: nowIso,
      },
      { type: 'attribute_exists', attr: 'pk' }
    );
    if (!userUpd.updated || !userUpd.item) {
      throw new DomainValidationError('PROFILE_NOT_FOUND', 'User profile not found for onboarding completion.', 400);
    }

    return {
      completed: true,
      profile: userUpd.item,
      biometrics: bioItem.payload,
      preferences: prefPayload,
    };
  }

  async logMeal(
    actor: AuthoritativeActor,
    mealLogId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(mealLogId, 'mealLogId');
    validateMealLogPayload(payload);
    const normalized = normalizeMealLogInput(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();
    const dateTimeIso = String(payload.dateTime);

    const normalizedPayload: Record<string, unknown> = {
      ...payload,
      id: safeId,
      name: String(normalized.name).trim(),
      kcal: Number(normalized.kcal),
      protein: Number(normalized.protein),
      carbs: Number(normalized.carbs),
      fat: Number(normalized.fat),
    };
    const item: UserDataItem = {
      pk,
      sk: KeyBuilders.mealSk(dateTimeIso, safeId),
      uid: actor.catalystUserId,
      entityType: 'MEAL_LOG',
      entityId: safeId,
      entityDateKey: `MEAL_LOG#${dateTimeIso}#${safeId}`,
      payload: normalizedPayload,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async updateMealLog(
    actor: AuthoritativeActor,
    mealId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(mealId, 'mealId');
    validateMealLogPayload(payload);
    const normalized = normalizeMealLogInput(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'MEAL#');
    const existing = all.find(item => item.entityId === safeId);

    if (!existing) {
      throw new DomainValidationError('MEAL_NOT_FOUND', `Meal log '${safeId}' not found.`, 404);
    }

    const nowIso = new Date().toISOString();
    const dateTimeIso = String(payload.dateTime);
    const nextSk = KeyBuilders.mealSk(dateTimeIso, safeId);
    const normalizedPayload: Record<string, unknown> = {
      ...existing.payload,
      ...payload,
      id: safeId,
      dateTime: dateTimeIso,
      name: String(normalized.name).trim(),
      kcal: Number(normalized.kcal),
      protein: Number(normalized.protein),
      carbs: Number(normalized.carbs),
      fat: Number(normalized.fat),
    };

    const updatedItem: UserDataItem = {
      pk,
      sk: nextSk,
      uid: actor.catalystUserId,
      entityType: 'MEAL_LOG',
      entityId: safeId,
      entityDateKey: `MEAL_LOG#${dateTimeIso}#${safeId}`,
      payload: normalizedPayload,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
      version: existing.version + 1,
    };

    if (nextSk !== existing.sk) {
      await this.db.insertItem('UserData', updatedItem);
      await this.db.deleteItem('UserData', { pk, sk: existing.sk });
      return updatedItem;
    }

    const res = await this.db.updateItem<UserDataItem>(
      'UserData',
      { pk, sk: existing.sk },
      {
        entityDateKey: updatedItem.entityDateKey,
        payload: updatedItem.payload,
        updatedAt: nowIso,
        version: existing.version + 1,
      },
      { type: 'equals', attr: 'version', value: existing.version }
    );
    const updateStatus = res.response.update?.[0]?.status ?? res.status;
    if (res.httpStatus !== 200 || updateStatus !== 'Success' || !res.updated || !res.item) {
      throw new DomainValidationError('MEAL_CONCURRENCY_CONFLICT', 'Concurrent update conflict on meal log.', 409);
    }
    return res.item;
  }

  async listDailyLogs(
    actor: AuthoritativeActor,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);
    if (options.startDate || options.endDate) {
      if (!options.startDate || !options.endDate || options.startDate > options.endDate) {
        throw new DomainValidationError(
          'INVALID_DAILY_LOG_QUERY',
          'Valid startDate and endDate (startDate <= endDate) are required.',
          400
        );
      }
      return this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyBetween: [`DAILY_LOG#${options.startDate}`, `DAILY_LOG#${options.endDate}\uffff`],
        scanDescending: true,
        limit: safeLimit,
        startKey: options.startKey,
        consistent_read: true,
      });
    }
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'DAILY_LOG#',
      scanDescending: true,
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async upsertDailyLog(
    actor: AuthoritativeActor,
    dateIso: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeDate = validateSafeIdentifier(dateIso, 'date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(safeDate)) {
      throw new DomainValidationError('INVALID_PATH_PARAMETER', 'date must match YYYY-MM-DD.', 400);
    }
    validateDailyLogPayload({ ...payload, date: safeDate });
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.dailyLogSk(safeDate);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();

    const prevPayload = existing?.payload ?? {};
    const rawWater = payload.waterLiters !== undefined ? Number(payload.waterLiters) : Number(prevPayload.waterLiters ?? 0);
    const waterLiters = Math.max(0, Math.min(20, Math.round(rawWater * 100) / 100));
    const fastingDeclared =
      payload.fastingDeclared !== undefined
        ? Boolean(payload.fastingDeclared)
        : Boolean(prevPayload.fastingDeclared ?? false);
    const notes =
      payload.notes !== undefined
        ? String(payload.notes).trim()
        : typeof prevPayload.notes === 'string'
          ? prevPayload.notes
          : '';
    const dayType =
      payload.dayType === 'base' || payload.dayType === 'strength' || payload.dayType === 'long_run'
        ? payload.dayType
        : prevPayload.dayType === 'strength' || prevPayload.dayType === 'long_run'
          ? prevPayload.dayType
          : 'base';
    const dayProfile =
      payload.dayProfile === 'Base' || payload.dayProfile === 'Fuerza' || payload.dayProfile === 'Fondo'
        ? payload.dayProfile
        : prevPayload.dayProfile === 'Base' ||
            prevPayload.dayProfile === 'Fuerza' ||
            prevPayload.dayProfile === 'Fondo'
          ? prevPayload.dayProfile
          : undefined;

    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'DAILY_LOG',
      entityId: safeDate,
      entityDateKey: `DAILY_LOG#${safeDate}#${safeDate}`,
      payload: {
        ...prevPayload,
        id: safeDate,
        date: safeDate,
        waterLiters,
        fastingDeclared,
        dayType,
        ...(dayProfile !== undefined ? { dayProfile } : {}),
        notes,
        updatedAt: nowIso,
      },
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async queryMealsByDateRange(
    actor: AuthoritativeActor,
    startDateIso: string,
    endDateIso: string,
    limit = 50,
    startKey?: string
  ) {
    if (!startDateIso || !endDateIso || startDateIso > endDateIso) {
      throw new DomainValidationError(
        'INVALID_MEAL_QUERY',
        'Valid startDate and endDate (startDate <= endDate) are required.',
        400
      );
    }
    const safeLimit = clampQueryLimit(limit);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyBetween: [`MEAL#${startDateIso}`, `MEAL#${endDateIso}\uffff`],
      limit: safeLimit,
      startKey,
      consistent_read: true,
    });
  }

  async listGroceries(
    actor: AuthoritativeActor,
    options: { status?: string; limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);
    if (options.status) {
      const all = await this.queryAllBySortPrefix(pk, 'GROCERY#');
      const filtered = all.filter(item => String(item.payload.status || 'pending') === options.status);
      const offset = options.startKey ? Number(Buffer.from(options.startKey, 'base64url').toString('utf8')) : 0;
      const items = filtered.slice(offset, offset + safeLimit);
      const nextStartKey =
        offset + safeLimit < filtered.length
          ? Buffer.from(String(offset + safeLimit), 'utf8').toString('base64url')
          : undefined;
      return { items, nextStartKey };
    }
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'GROCERY#',
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async clearCompletedGroceries(actor: AuthoritativeActor): Promise<{
    deletedCount: number;
    batchCalls: number;
    atomicBatch: boolean;
  }> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'GROCERY#');
    const completed = all.filter(item => {
      const st = String(item.payload.status || 'pending');
      return st === 'bought' || st === 'completed';
    });
    if (completed.length === 0) {
      return { deletedCount: 0, batchCalls: 0, atomicBatch: true };
    }
    const res = await this.db.deleteBatch(
      'UserData',
      completed.map(item => ({ pk: item.pk, sk: item.sk }))
    );
    return {
      deletedCount: res.count,
      batchCalls: res.batchCalls,
      atomicBatch: res.batchCalls <= 1,
    };
  }

  /**
   * Synchronizes grocery items in Catalyst <=25 item batches.
   * - `replaceExisting === true` (default / batch 0): replaces caller's entire GROCERY# partition slice.
   * - `replaceExisting === false` (continuation batch 1..N or targeted retry): replaces ONLY the keys
   *   present in `groceries` so retries never duplicate items and never wipe previously committed batches.
   * - NOTE: Multi-batch sync (`batchCalls > 1`) is NON-ATOMIC across Catalyst API calls.
   */
  async syncMealPlanToGroceries(
    actor: AuthoritativeActor,
    groceries: Array<{ id: string; payload: Record<string, unknown> }>,
    options: { replaceExisting?: boolean } = {}
  ): Promise<{ inserted: number; batchCalls: number; replaceExisting: boolean; atomicBatch: boolean }> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();
    const replaceExisting = options.replaceExisting !== false;

    const items: UserDataItem[] = groceries.map(g => {
      const safeId = validateSafeIdentifier(g.id, 'grocery.id');
      validateGroceryPayload(g.payload);
      return {
        pk,
        sk: KeyBuilders.grocerySk(safeId),
        uid: actor.catalystUserId,
        entityType: 'GROCERY',
        entityId: safeId,
        entityDateKey: `GROCERY#${nowIso}#${safeId}`,
        payload: { ...g.payload, id: safeId },
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };
    });

    if (replaceExisting) {
      const existing = await this.queryAllBySortPrefix(pk, 'GROCERY#');
      if (existing.length > 0) {
        await this.db.deleteBatch(
          'UserData',
          existing.map(e => ({ pk: e.pk, sk: e.sk }))
        );
      }
    } else if (items.length > 0) {
      // Idempotent chunk retry: remove any prior items with the same deterministic GROCERY#<id> keys
      await this.db.deleteBatch(
        'UserData',
        items.map(i => ({ pk: i.pk, sk: i.sk }))
      );
    }

    if (items.length === 0) {
      return { inserted: 0, batchCalls: 0, replaceExisting, atomicBatch: true };
    }

    const res = await this.db.insertBatch('UserData', items);
    return {
      inserted: res.count,
      batchCalls: res.batchCalls,
      replaceExisting,
      atomicBatch: res.batchCalls <= 1 && replaceExisting,
    };
  }

  async listExecutedWorkouts(
    actor: AuthoritativeActor,
    options: {
      status?: 'in_progress' | 'completed' | 'abandoned';
      startDate?: string;
      endDate?: string;
      limit?: number;
      startKey?: string;
    } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);

    if (options.startDate || options.endDate) {
      if (!options.startDate || !options.endDate || options.startDate > options.endDate) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Both startDate and endDate (startDate <= endDate) are required for date range queries.',
          400
        );
      }
      const page = await this.db.queryIndex<UserDataItem>('UserData', {
        indexName: 'GSI_UserEntityDate',
        partitionKeyValue: pk,
        sortKeyBetween: [
          `EXECUTED_WORKOUT#${options.startDate}`,
          `EXECUTED_WORKOUT#${options.endDate}\uffff`,
        ],
        scanDescending: true,
        limit: safeLimit,
        startKey: options.startKey,
      });
      if (options.status) {
        return {
          items: page.items.filter(item => item.payload.status === options.status),
          nextStartKey: page.nextStartKey,
        };
      }
      return page;
    }

    if (options.status) {
      const all = await this.queryAllBySortPrefix(pk, 'WORKOUT#');
      const filtered = all
        .filter(item => item.payload.status === options.status)
        .sort((a, b) => String(b.payload.startedAt || b.createdAt).localeCompare(String(a.payload.startedAt || a.createdAt)));
      const offset = options.startKey ? Number(Buffer.from(options.startKey, 'base64url').toString('utf8')) : 0;
      const items = filtered.slice(offset, offset + safeLimit);
      const nextStartKey =
        offset + safeLimit < filtered.length
          ? Buffer.from(String(offset + safeLimit), 'utf8').toString('base64url')
          : undefined;
      return { items, nextStartKey };
    }

    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'WORKOUT#',
      scanDescending: true,
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async getExecutedWorkoutDetail(
    actor: AuthoritativeActor,
    workoutId: string
  ): Promise<{ workout: Record<string, unknown>; sets: Array<Record<string, unknown>>; item: UserDataItem }> {
    const safeWorkoutId = validateSafeIdentifier(workoutId, 'workoutId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const workoutItem = await this.findExecutedWorkoutById(pk, safeWorkoutId);
    if (!workoutItem) {
      throw new DomainValidationError('WORKOUT_NOT_FOUND', 'ExecutedWorkout not found.', 404);
    }
    const sets = await this.queryAllBySortPrefix(pk, `SET#${safeWorkoutId}#`);
    sets.sort((a, b) => {
      const setNumA = Number(a.payload.setNumber ?? 0);
      const setNumB = Number(b.payload.setNumber ?? 0);
      if (setNumA !== setNumB) return setNumA - setNumB;
      return String(a.payload.completedAt || a.createdAt).localeCompare(String(b.payload.completedAt || b.createdAt));
    });
    return {
      workout: workoutItem.payload,
      sets: sets.map(s => s.payload),
      item: workoutItem,
    };
  }

  async startExecutedWorkout(
    actor: AuthoritativeActor,
    workoutId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeWorkoutId = validateSafeIdentifier(workoutId, 'workoutId');
    const normalizedInput: Record<string, unknown> = {
      ...payload,
      status: payload.status ?? 'in_progress',
    };
    if (normalizedInput.status !== 'in_progress') {
      throw new DomainValidationError(
        'INVALID_WORKOUT_STATUS',
        `New executedWorkout must start with status 'in_progress', got '${String(normalizedInput.status)}'.`,
        400
      );
    }
    validateExecutedWorkoutCreate(normalizedInput);

    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const startedAt = String(normalizedInput.startedAt);
    const sk = KeyBuilders.executedWorkoutSk(startedAt, safeWorkoutId);

    // Explicit existence check (Blocker 1 lesson: Catalyst insertItems ignores conditions on absent items)
    const existing = await this.findExecutedWorkoutById(pk, safeWorkoutId, startedAt);
    if (existing) {
      throw new DomainValidationError('WORKOUT_ALREADY_EXISTS', `Workout '${safeWorkoutId}' already exists.`, 409);
    }

    // Single active session invariant (mirrors frontend domain policy)
    const allWorkouts = await this.queryAllBySortPrefix(pk, 'WORKOUT#');
    const otherActive = allWorkouts.find(w => w.payload.status === 'in_progress');
    if (otherActive) {
      throw new DomainValidationError(
        'ACTIVE_WORKOUT_ALREADY_OPEN',
        `Another workout '${otherActive.entityId}' is currently in_progress. Complete or abandon it before starting another.`,
        409
      );
    }

    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'EXECUTED_WORKOUT',
      entityId: safeWorkoutId,
      entityDateKey: `EXECUTED_WORKOUT#${startedAt}#${safeWorkoutId}`,
      payload: {
        durationSeconds: 0,
        totalTonnageKg: 0,
        totalCompletedSets: 0,
        totalReps: 0,
        averageRir: null,
        ...normalizedInput,
        id: safeWorkoutId,
        status: 'in_progress',
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async logWorkoutSet(
    actor: AuthoritativeActor,
    sessionId: string,
    workoutStartedAt: string | undefined,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeSetId = validateSafeIdentifier(sessionId, 'setId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const executedWorkoutId = validateSafeIdentifier(payload.executedWorkoutId, 'executedWorkoutId');
    const setSk = KeyBuilders.workoutSetSk(executedWorkoutId, safeSetId);

    // Idempotent offline sync replay guard for deterministic client set IDs
    const existingSet = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk: setSk }, { consistent_read: true });
    if (existingSet) {
      return existingSet;
    }

    const parent = await this.findExecutedWorkoutById(pk, executedWorkoutId, workoutStartedAt);
    const parentStatus = parent ? String(parent.payload.status || '') : null;

    validateWorkoutSetPayload(payload, parentStatus);

    const weightKg = Number(payload.weightKg);
    const reps = Number(payload.reps);
    const setType = typeof payload.type === 'string' && payload.type ? payload.type : 'effective';
    const completed = payload.completed !== false;
    const computed1RM =
      setType === 'warmup'
        ? 0
        : reps === 1
          ? weightKg
          : Math.round(weightKg * (1 + reps / 30) * 10) / 10;

    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk: setSk,
      uid: actor.catalystUserId,
      entityType: 'WORKOUT_SET',
      entityId: safeSetId,
      entityDateKey: `WORKOUT_SET#${nowIso}#${safeSetId}`,
      payload: {
        ...payload,
        id: safeSetId,
        executedWorkoutId,
        type: setType,
        completed,
        estimated1RM: computed1RM,
        completedAt: typeof payload.completedAt === 'string' && payload.completedAt ? payload.completedAt : nowIso,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async completeExecutedWorkout(
    actor: AuthoritativeActor,
    workoutId: string,
    startedAt: string | undefined,
    finalStatus: 'completed' | 'abandoned',
    summaryPatch: Record<string, unknown> = {}
  ): Promise<UserDataItem> {
    const safeWorkoutId = validateSafeIdentifier(workoutId, 'workoutId');
    if (finalStatus !== 'completed' && finalStatus !== 'abandoned') {
      throw new DomainValidationError(
        'INVALID_WORKOUT_STATUS',
        `finalStatus must be 'completed' or 'abandoned'.`,
        400
      );
    }
    validateWorkoutCompleteSummary(summaryPatch);

    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const existing = await this.findExecutedWorkoutById(pk, safeWorkoutId, startedAt);

    if (!existing) {
      throw new DomainValidationError('WORKOUT_NOT_FOUND', 'ExecutedWorkout not found.', 404);
    }
    assertExecutedWorkoutMutable(String(existing.payload.status || ''));

    // Authoritative server-side summary aggregation strictly excluding warmup sets
    const persistedSets = await this.queryAllBySortPrefix(pk, `SET#${safeWorkoutId}#`);
    const workingSets = persistedSets.filter(s => s.payload.completed !== false && s.payload.type !== 'warmup');
    const warmupSets = persistedSets.filter(s => s.payload.type === 'warmup');

    const totalTonnageKg = workingSets.reduce(
      (sum, s) => sum + Math.round(Number(s.payload.weightKg || 0) * Number(s.payload.reps || 0)),
      0
    );
    const totalCompletedSets = workingSets.length;
    const totalReps = workingSets.reduce((sum, s) => sum + Number(s.payload.reps || 0), 0);
    const averageRir =
      workingSets.length > 0
        ? Math.round((workingSets.reduce((sum, s) => sum + Number(s.payload.rir || 0), 0) / workingSets.length) * 10) / 10
        : null;

    const nowIso = new Date().toISOString();
    const nextPayload = {
      ...existing.payload,
      ...summaryPatch,
      id: safeWorkoutId,
      status: finalStatus,
      completedAt: nowIso,
      totalTonnageKg,
      totalCompletedSets,
      totalReps,
      averageRir,
      totalWarmupSets: warmupSets.length,
    };

    const res = await this.db.updateItem<UserDataItem>(
      'UserData',
      { pk, sk: existing.sk },
      {
        payload: nextPayload,
        updatedAt: nowIso,
        version: existing.version + 1,
      },
      { type: 'equals', attr: 'version', value: existing.version }
    );

    const updateStatus = res.response.update?.[0]?.status ?? res.status;
    if (res.httpStatus !== 200 || updateStatus !== 'Success' || !res.updated || !res.item) {
      throw new DomainValidationError(
        'WORKOUT_CONCURRENCY_CONFLICT',
        `Workout update rejected by Catalyst (${updateStatus}).`,
        409
      );
    }
    return res.item;
  }

  async listCardioSessions(
    actor: AuthoritativeActor,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);

    if (options.startDate || options.endDate) {
      if (!options.startDate || !options.endDate || options.startDate > options.endDate) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Both startDate and endDate (startDate <= endDate) are required for date range queries.',
          400
        );
      }
      return this.db.queryIndex<UserDataItem>('UserData', {
        indexName: 'GSI_UserEntityDate',
        partitionKeyValue: pk,
        sortKeyBetween: [
          `CARDIO_SESSION#${options.startDate}`,
          `CARDIO_SESSION#${options.endDate}\uffff`,
        ],
        scanDescending: true,
        limit: safeLimit,
        startKey: options.startKey,
      });
    }

    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'CARDIO#',
      scanDescending: true,
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  private normalizeCardioPayload(safeId: string, payload: Record<string, unknown>): { dateIso: string; normalizedPayload: Record<string, unknown> } {
    const dateIso = String(payload.date).slice(0, 10);
    const avgHeartRate = payload.avgHeartRate ?? payload.avgHr;
    const maxHeartRate = payload.maxHeartRate ?? payload.maxHr;
    const durationSeconds =
      typeof payload.durationSeconds === 'number' && Number.isFinite(payload.durationSeconds)
        ? Math.round(payload.durationSeconds)
        : typeof payload.durationMinutes === 'number' && Number.isFinite(payload.durationMinutes)
          ? Math.round(payload.durationMinutes * 60)
          : 60;
    const durationMinutes =
      typeof payload.durationMinutes === 'number' && Number.isFinite(payload.durationMinutes)
        ? Number(payload.durationMinutes.toFixed(2))
        : Number(Math.max(0.1, durationSeconds / 60).toFixed(2));
    const distanceKm =
      typeof payload.distanceKm === 'number' && Number.isFinite(payload.distanceKm)
        ? Number(payload.distanceKm.toFixed(2))
        : undefined;
    const paceSecPerKm =
      typeof payload.paceSecPerKm === 'number' && Number.isFinite(payload.paceSecPerKm)
        ? Math.round(payload.paceSecPerKm)
        : distanceKm && distanceKm > 0
          ? Math.round(durationSeconds / distanceKm)
          : undefined;

    const normalizedPayload: Record<string, unknown> = {
      ...payload,
      id: safeId,
      date: dateIso,
      durationMinutes,
      durationSeconds,
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      ...(paceSecPerKm !== undefined && paceSecPerKm >= 60 && paceSecPerKm <= 2400 ? { paceSecPerKm } : {}),
      ...(avgHeartRate !== undefined ? { avgHeartRate: Number(avgHeartRate) } : {}),
      ...(maxHeartRate !== undefined ? { maxHeartRate: Number(maxHeartRate) } : {}),
    };

    return { dateIso, normalizedPayload };
  }

  async addCardioSession(actor: AuthoritativeActor, cardioId: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(cardioId, 'cardioId');
    validateCardioPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();
    const { dateIso, normalizedPayload } = this.normalizeCardioPayload(safeId, payload);

    const item: UserDataItem = {
      pk,
      sk: KeyBuilders.cardioSk(dateIso, safeId),
      uid: actor.catalystUserId,
      entityType: 'CARDIO_SESSION',
      entityId: safeId,
      entityDateKey: `CARDIO_SESSION#${dateIso}#${safeId}`,
      payload: normalizedPayload,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async updateCardioSession(actor: AuthoritativeActor, cardioId: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(cardioId, 'cardioId');
    validateCardioPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'CARDIO#');
    const existing = all.find(item => item.entityId === safeId);

    if (!existing) {
      throw new DomainValidationError('CARDIO_NOT_FOUND', `Cardio session '${safeId}' not found.`, 404);
    }

    const nowIso = new Date().toISOString();
    const { dateIso, normalizedPayload } = this.normalizeCardioPayload(safeId, payload);
    const nextSk = KeyBuilders.cardioSk(dateIso, safeId);

    const updatedItem: UserDataItem = {
      pk,
      sk: nextSk,
      uid: actor.catalystUserId,
      entityType: 'CARDIO_SESSION',
      entityId: safeId,
      entityDateKey: `CARDIO_SESSION#${dateIso}#${safeId}`,
      payload: normalizedPayload,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
      version: existing.version + 1,
    };

    if (nextSk !== existing.sk) {
      await this.db.insertItem('UserData', updatedItem);
      await this.db.deleteItem('UserData', { pk, sk: existing.sk });
      return updatedItem;
    }

    await this.db.updateItem('UserData', updatedItem, existing.version);
    return updatedItem;
  }

  async listNotifications(
    actor: AuthoritativeActor,
    options: { unreadOnly?: boolean; startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);

    if (options.startDate || options.endDate) {
      if (!options.startDate || !options.endDate || options.startDate > options.endDate) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Both startDate and endDate (startDate <= endDate) are required for date range queries.',
          400
        );
      }
      const page = await this.db.queryIndex<UserDataItem>('UserData', {
        indexName: 'GSI_UserEntityDate',
        partitionKeyValue: pk,
        sortKeyBetween: [
          `NOTIFICATION#${options.startDate}`,
          `NOTIFICATION#${options.endDate}\uffff`,
        ],
        scanDescending: true,
        limit: safeLimit,
        startKey: options.startKey,
      });
      if (options.unreadOnly) {
        return {
          items: page.items.filter(n => !Boolean(n.payload.read)),
          nextStartKey: page.nextStartKey,
        };
      }
      return page;
    }

    if (options.unreadOnly) {
      const all = await this.queryAllBySortPrefix(pk, 'NOTIF#');
      const filtered = all
        .filter(n => !Boolean(n.payload.read))
        .sort((a, b) => b.sk.localeCompare(a.sk));
      const offset = options.startKey ? Number(Buffer.from(options.startKey, 'base64url').toString('utf8')) : 0;
      const items = filtered.slice(offset, offset + safeLimit);
      const nextStartKey =
        offset + safeLimit < filtered.length
          ? Buffer.from(String(offset + safeLimit), 'utf8').toString('base64url')
          : undefined;
      return { items, nextStartKey };
    }

    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'NOTIF#',
      scanDescending: true,
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async createNotification(actor: AuthoritativeActor, notificationId: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(notificationId, 'notificationId');
    validateNotificationPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk: KeyBuilders.notificationSk(nowIso, safeId),
      uid: actor.catalystUserId,
      entityType: 'NOTIFICATION',
      entityId: safeId,
      entityDateKey: `NOTIFICATION#${nowIso}#${safeId}`,
      payload: { ...payload, id: safeId, read: Boolean(payload.read ?? false), createdAt: nowIso },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async deleteNotification(
    actor: AuthoritativeActor,
    notificationId: string
  ): Promise<{ deleted: boolean; notificationId: string }> {
    const safeId = validateSafeIdentifier(notificationId, 'notificationId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'NOTIF#');
    const found = all.find(item => item.entityId === safeId);
    if (!found) {
      return { deleted: false, notificationId: safeId };
    }
    const res = await this.db.deleteItem('UserData', { pk, sk: found.sk });
    return { deleted: res.deleted, notificationId: safeId };
  }

  async listRecipes(
    actor: AuthoritativeActor,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'RECIPE#',
      limit: clampQueryLimit(options.limit),
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async saveRecipe(actor: AuthoritativeActor, recipeId: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(recipeId, 'recipeId');
    validateRecipePayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.recipeSk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'RECIPE',
      entityId: safeId,
      entityDateKey: `RECIPE#${nowIso}#${safeId}`,
      payload: { ...payload, id: safeId, updatedAt: nowIso },
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async listMealPlans(
    actor: AuthoritativeActor,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'PLAN#',
      scanDescending: true,
      limit: clampQueryLimit(options.limit),
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async saveMealPlan(actor: AuthoritativeActor, weekStart: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeWeekStart = validateSafeIdentifier(weekStart, 'weekStart');
    validateMealPlanPayload({ ...payload, weekStart: safeWeekStart });
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.mealPlanSk(safeWeekStart);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'MEAL_PLAN',
      entityId: safeWeekStart,
      entityDateKey: `MEAL_PLAN#${safeWeekStart}#${safeWeekStart}`,
      payload: { ...payload, weekStart: safeWeekStart, updatedAt: nowIso },
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async listWorkoutRoutines(
    actor: AuthoritativeActor,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const page = await this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'ROUTINE#',
      limit: clampQueryLimit(options.limit),
      startKey: options.startKey,
      consistent_read: true,
    });
    return {
      items: page.items.map(item => this.normalizeRoutineItem(item)),
      nextStartKey: page.nextStartKey,
    };
  }

  async createWorkoutRoutine(
    actor: AuthoritativeActor,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    validateWorkoutRoutinePayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeId =
      payload.id !== undefined
        ? validateSafeIdentifier(payload.id, 'id')
        : `routine_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const sk = KeyBuilders.routineSk(safeId);

    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (existing) {
      throw new DomainValidationError(
        'ROUTINE_ALREADY_EXISTS',
        `Workout routine '${safeId}' already exists.`,
        409
      );
    }

    const existingRoutines = await this.queryAllBySortPrefix(pk, 'ROUTINE#');
    const shouldActivate =
      payload.isActive !== undefined
        ? Boolean(payload.isActive)
        : payload.isDefault !== undefined
          ? Boolean(payload.isDefault)
          : existingRoutines.length === 0;

    const nowIso = new Date().toISOString();
    if (shouldActivate) {
      const toDeactivate = existingRoutines.filter(r =>
        Boolean(r.payload?.isActive ?? r.payload?.isDefault)
      );
      if (toDeactivate.length > 0) {
        const cleared = toDeactivate.map(r => ({
          ...r,
          entityType: 'training_routine' as UserDataEntityType,
          entityDateKey: `training_routine#${nowIso}#${r.entityId}`,
          payload: {
            ...r.payload,
            id: r.entityId,
            isActive: false,
            isDefault: false,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          version: r.version + 1,
        }));
        await this.db.insertBatch('UserData', cleared);
      }
    }

    const daysArray = Array.isArray(payload.days) ? payload.days : [];
    const derivedFrequency =
      typeof payload.frequencyDays === 'number' && Number.isFinite(payload.frequencyDays)
        ? payload.frequencyDays
        : daysArray.length > 0
          ? Math.max(1, daysArray.filter((d: any) => !d?.isRestDay).length || daysArray.length)
          : 3;

    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'training_routine',
      entityId: safeId,
      entityDateKey: `training_routine#${nowIso}#${safeId}`,
      payload: {
        ...payload,
        id: safeId,
        description: typeof payload.description === 'string' ? payload.description : '',
        goal: typeof payload.goal === 'string' ? payload.goal : 'hipertrofia',
        frequencyDays: derivedFrequency,
        days: daysArray,
        isActive: shouldActivate,
        isDefault: shouldActivate,
        createdAt: typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : nowIso,
        updatedAt: nowIso,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async saveWorkoutRoutine(actor: AuthoritativeActor, routineId: string, payload: Record<string, unknown>): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(routineId, 'routineId');
    validateWorkoutRoutinePayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.routineSk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();

    const prevActive = Boolean(existing?.payload?.isActive ?? existing?.payload?.isDefault);
    const shouldActivate =
      payload.isActive !== undefined
        ? Boolean(payload.isActive)
        : payload.isDefault !== undefined
          ? Boolean(payload.isDefault)
          : prevActive;

    if (shouldActivate) {
      const otherRoutines = (await this.queryAllBySortPrefix(pk, 'ROUTINE#')).filter(
        r => r.entityId !== safeId && Boolean(r.payload?.isActive ?? r.payload?.isDefault)
      );
      if (otherRoutines.length > 0) {
        const cleared = otherRoutines.map(r => ({
          ...r,
          entityType: 'training_routine' as UserDataEntityType,
          entityDateKey: `training_routine#${nowIso}#${r.entityId}`,
          payload: {
            ...r.payload,
            id: r.entityId,
            isActive: false,
            isDefault: false,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          version: r.version + 1,
        }));
        await this.db.insertBatch('UserData', cleared);
      }
    }

    const createdAt =
      existing?.createdAt ??
      (typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : nowIso);

    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'training_routine',
      entityId: safeId,
      entityDateKey: `training_routine#${nowIso}#${safeId}`,
      payload: {
        ...payload,
        id: safeId,
        isActive: shouldActivate,
        isDefault: shouldActivate,
        createdAt,
        updatedAt: nowIso,
      },
      createdAt,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async deleteWorkoutRoutine(
    actor: AuthoritativeActor,
    routineId: string
  ): Promise<{ deleted: boolean; routineId: string }> {
    const safeId = validateSafeIdentifier(routineId, 'routineId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.routineSk(safeId) });
    return { deleted: res.deleted, routineId: safeId };
  }

  async listMesocycles(
    actor: AuthoritativeActor,
    options: { limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const page = await this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'MESOCYCLE#',
      limit: clampQueryLimit(options.limit),
      startKey: options.startKey,
      consistent_read: true,
    });
    return {
      items: page.items.map(item => this.normalizeMesocycleItem(item)),
      nextStartKey: page.nextStartKey,
    };
  }

  async createMesocycle(
    actor: AuthoritativeActor,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    validateMesocyclePayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeId =
      payload.id !== undefined
        ? validateSafeIdentifier(payload.id, 'id')
        : `meso_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const sk = KeyBuilders.mesocycleSk(safeId);

    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (existing) {
      throw new DomainValidationError(
        'MESOCYCLE_ALREADY_EXISTS',
        `Mesocycle '${safeId}' already exists.`,
        409
      );
    }

    const nowIso = new Date().toISOString();
    const status = String(payload.status) as 'active' | 'completed' | 'paused';
    if (status === 'active') {
      const otherActive = (await this.queryAllBySortPrefix(pk, 'MESOCYCLE#')).filter(
        m => m.entityId !== safeId && m.payload?.status === 'active'
      );
      if (otherActive.length > 0) {
        const paused = otherActive.map(m => ({
          ...m,
          entityType: 'mesocycle' as UserDataEntityType,
          entityDateKey: `mesocycle#${nowIso}#${m.entityId}`,
          payload: {
            ...m.payload,
            id: m.entityId,
            status: 'paused',
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          version: m.version + 1,
        }));
        await this.db.insertBatch('UserData', paused);
      }
    }

    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'mesocycle',
      entityId: safeId,
      entityDateKey: `mesocycle#${nowIso}#${safeId}`,
      payload: {
        id: safeId,
        name: String(payload.name).trim(),
        routineId: typeof payload.routineId === 'string' && payload.routineId.trim() ? payload.routineId.trim() : undefined,
        goal: String(payload.goal),
        startDate: String(payload.startDate).trim(),
        durationWeeks: Number(payload.durationWeeks),
        status,
        isDeloadWeek: Boolean(payload.isDeloadWeek),
        notes: typeof payload.notes === 'string' ? payload.notes.trim() : undefined,
        createdAt: typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : nowIso,
        updatedAt: nowIso,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async saveMesocycle(
    actor: AuthoritativeActor,
    mesocycleId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(mesocycleId, 'mesocycleId');
    validateMesocyclePayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.mesocycleSk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();
    const status = String(payload.status) as 'active' | 'completed' | 'paused';

    if (status === 'active') {
      const otherActive = (await this.queryAllBySortPrefix(pk, 'MESOCYCLE#')).filter(
        m => m.entityId !== safeId && m.payload?.status === 'active'
      );
      if (otherActive.length > 0) {
        const paused = otherActive.map(m => ({
          ...m,
          entityType: 'mesocycle' as UserDataEntityType,
          entityDateKey: `mesocycle#${nowIso}#${m.entityId}`,
          payload: {
            ...m.payload,
            id: m.entityId,
            status: 'paused',
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          version: m.version + 1,
        }));
        await this.db.insertBatch('UserData', paused);
      }
    }

    const createdAt =
      existing?.createdAt ??
      (typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : nowIso);

    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'mesocycle',
      entityId: safeId,
      entityDateKey: `mesocycle#${nowIso}#${safeId}`,
      payload: {
        id: safeId,
        name: String(payload.name).trim(),
        routineId: typeof payload.routineId === 'string' && payload.routineId.trim() ? payload.routineId.trim() : undefined,
        goal: String(payload.goal),
        startDate: String(payload.startDate).trim(),
        durationWeeks: Number(payload.durationWeeks),
        status,
        isDeloadWeek:
          payload.isDeloadWeek !== undefined
            ? Boolean(payload.isDeloadWeek)
            : Boolean(existing?.payload?.isDeloadWeek),
        notes: typeof payload.notes === 'string' ? payload.notes.trim() : undefined,
        createdAt,
        updatedAt: nowIso,
      },
      createdAt,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };

    await this.db.insertItem('UserData', item);
    return item;
  }

  async deleteMesocycle(
    actor: AuthoritativeActor,
    mesocycleId: string
  ): Promise<{ deleted: boolean; mesocycleId: string }> {
    const safeId = validateSafeIdentifier(mesocycleId, 'mesocycleId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.mesocycleSk(safeId) });
    return { deleted: res.deleted, mesocycleId: safeId };
  }

  async listBiometricLogs(
    actor: AuthoritativeActor,
    options: { startDate?: string; endDate?: string; limit?: number; startKey?: string } = {}
  ): Promise<QueryPageResult<UserDataItem>> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const safeLimit = clampQueryLimit(options.limit);
    if (options.startDate || options.endDate) {
      if (!options.startDate || !options.endDate || options.startDate > options.endDate) {
        throw new DomainValidationError(
          'INVALID_BIOMETRIC_LOG_QUERY',
          'Valid startDate and endDate (startDate <= endDate) are required.',
          400
        );
      }
      return this.db.queryTable<UserDataItem>('UserData', {
        partitionKeyValue: pk,
        sortKeyBetween: [`BIOLOG#${options.startDate}`, `BIOLOG#${options.endDate}\uffff`],
        scanDescending: true,
        limit: safeLimit,
        startKey: options.startKey,
        consistent_read: true,
      });
    }
    return this.db.queryTable<UserDataItem>('UserData', {
      partitionKeyValue: pk,
      sortKeyPrefix: 'BIOLOG#',
      scanDescending: true,
      limit: safeLimit,
      startKey: options.startKey,
      consistent_read: true,
    });
  }

  async recordBiometricLog(
    actor: AuthoritativeActor,
    logId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(logId, 'logId');
    validateBiometricLogPayload(payload);
    const nowIso = new Date().toISOString();
    const safeDate =
      typeof payload.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.date.trim())
        ? payload.date.trim()
        : nowIso.slice(0, 10);
    const weightKg = Math.round(Number(payload.weightKg) * 10) / 10;
    const bodyFatPct =
      typeof payload.bodyFatPct === 'number' && Number.isFinite(payload.bodyFatPct)
        ? Math.round(payload.bodyFatPct * 10) / 10
        : undefined;
    const heightCm =
      typeof payload.heightCm === 'number' && Number.isFinite(payload.heightCm)
        ? Math.round(payload.heightCm)
        : undefined;
    const notes = typeof payload.notes === 'string' && payload.notes.trim() ? payload.notes.trim().slice(0, 500) : undefined;

    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.biometricLogSk(safeDate, safeId);
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'biometric_log',
      entityId: safeId,
      entityDateKey: `biometric_log#${safeDate}#${safeId}`,
      payload: {
        id: safeId,
        date: safeDate,
        recordedAt: nowIso,
        weightKg,
        ...(bodyFatPct !== undefined ? { bodyFatPct } : {}),
        ...(heightCm !== undefined ? { heightCm } : {}),
        ...(notes ? { notes } : {}),
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async saveBiometrics(actor: AuthoritativeActor, payload: Record<string, unknown>): Promise<UserDataItem> {
    validateBiometricsPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.biometricsSk();
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();

    const {
      recordHistory,
      logDate,
      logNotes,
      ...cleanBiometricsInput
    } = payload as Record<string, unknown>;
    const enrichedPayload = normalizeAndEnrichBiometrics(cleanBiometricsInput);
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'BIOMETRICS',
      entityId: 'current',
      entityDateKey: `BIOMETRICS#${nowIso}#current`,
      payload: enrichedPayload,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);

    const prevWeight = Number(existing?.payload?.weightKg);
    const nextWeight = Number(enrichedPayload.weightKg);
    const weightChanged =
      !existing || !Number.isFinite(prevWeight) || Math.abs(prevWeight - nextWeight) >= 0.05;
    if (recordHistory === true || weightChanged) {
      const autoLogId = `bio_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      await this.recordBiometricLog(actor, autoLogId, {
        date: typeof logDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(logDate) ? logDate : nowIso.slice(0, 10),
        weightKg: nextWeight,
        ...(typeof enrichedPayload.bodyFatPct === 'number' ? { bodyFatPct: enrichedPayload.bodyFatPct } : {}),
        ...(typeof enrichedPayload.heightCm === 'number' ? { heightCm: enrichedPayload.heightCm } : {}),
        ...(typeof logNotes === 'string' && logNotes.trim() ? { notes: logNotes.trim() } : {}),
      });
    }

    return item;
  }

  async savePreferences(actor: AuthoritativeActor, payload: Record<string, unknown>): Promise<UserDataItem> {
    validatePreferencesPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.preferencesSk();
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'PREFERENCES',
      entityId: 'settings',
      entityDateKey: `PREFERENCES#${nowIso}#settings`,
      payload: { ...payload },
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async deleteMeal(actor: AuthoritativeActor, mealId: string): Promise<{ deleted: boolean; mealId: string }> {
    const safeId = validateSafeIdentifier(mealId, 'mealId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'MEAL#');
    const found = all.find(item => item.entityId === safeId);

    if (!found) {
      return { deleted: false, mealId: safeId };
    }
    const res = await this.db.deleteItem('UserData', { pk, sk: found.sk });
    return { deleted: res.deleted, mealId: safeId };
  }

  async deleteRecipe(actor: AuthoritativeActor, recipeId: string): Promise<{ deleted: boolean; recipeId: string }> {
    const safeId = validateSafeIdentifier(recipeId, 'recipeId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.recipeSk(safeId) });
    return { deleted: res.deleted, recipeId: safeId };
  }

  async addManualGrocery(
    actor: AuthoritativeActor,
    groceryId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(groceryId, 'groceryId');
    validateGroceryPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.grocerySk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (existing) {
      throw new DomainValidationError('GROCERY_ALREADY_EXISTS', `Grocery item '${safeId}' already exists.`, 409);
    }
    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'GROCERY',
      entityId: safeId,
      entityDateKey: `GROCERY#${nowIso}#${safeId}`,
      payload: {
        status: 'pending',
        ...payload,
        id: safeId,
        origin: 'manual',
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async toggleGroceryStatus(
    actor: AuthoritativeActor,
    groceryId: string,
    patch: Record<string, unknown> = {}
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(groceryId, 'groceryId');
    validateGroceryStatusPatch(patch);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.grocerySk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (!existing) {
      throw new DomainValidationError('GROCERY_NOT_FOUND', `Grocery item '${safeId}' not found.`, 404);
    }

    const editFieldKeys = ['name', 'quantity', 'unit', 'department', 'notes', 'isCustomized', 'calculatedQuantity'] as const;
    const hasEditFields = editFieldKeys.some(k => patch[k] !== undefined);
    const currentStatus = String(existing.payload.status || 'pending');
    const nextStatus =
      patch.status !== undefined
        ? String(patch.status)
        : hasEditFields
          ? currentStatus
          : currentStatus === 'bought'
            ? 'pending'
            : 'bought';

    const nowIso = new Date().toISOString();
    const nextPayload: Record<string, unknown> = {
      ...existing.payload,
      ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
      ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
      ...(patch.calculatedQuantity !== undefined ? { calculatedQuantity: patch.calculatedQuantity } : {}),
      ...(patch.unit !== undefined ? { unit: String(patch.unit).trim() } : {}),
      ...(patch.department !== undefined ? { department: String(patch.department).trim() } : {}),
      ...(patch.notes !== undefined ? { notes: String(patch.notes) } : {}),
      ...(patch.isCustomized !== undefined ? { isCustomized: Boolean(patch.isCustomized) } : {}),
      id: safeId,
      status: nextStatus,
    };

    const res = await this.db.updateItem<UserDataItem>(
      'UserData',
      { pk, sk },
      { payload: nextPayload, updatedAt: nowIso, version: existing.version + 1 },
      { type: 'equals', attr: 'version', value: existing.version }
    );
    const updateStatus = res.response.update?.[0]?.status ?? res.status;
    if (res.httpStatus !== 200 || updateStatus !== 'Success' || !res.updated || !res.item) {
      throw new DomainValidationError('GROCERY_CONCURRENCY_CONFLICT', 'Concurrent update conflict on grocery item.', 409);
    }
    return res.item;
  }

  async deleteGrocery(actor: AuthoritativeActor, groceryId: string): Promise<{ deleted: boolean; groceryId: string }> {
    const safeId = validateSafeIdentifier(groceryId, 'groceryId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.grocerySk(safeId) });
    return { deleted: res.deleted, groceryId: safeId };
  }

  async activateWorkoutRoutine(
    actor: AuthoritativeActor,
    routineId: string
  ): Promise<{ routine: Record<string, unknown>; routines: Array<Record<string, unknown>> }> {
    const safeId = validateSafeIdentifier(routineId, 'routineId');

    const dbWithTx = this.db as unknown as {
      setActiveTrainingRoutine?: (
        uid: string,
        rid: string
      ) => Promise<{ activeRoutine: Record<string, unknown> | null; routines: Array<Record<string, unknown>> }>;
    };

    if (typeof dbWithTx.setActiveTrainingRoutine === 'function') {
      const res = await dbWithTx.setActiveTrainingRoutine(actor.catalystUserId, safeId);
      if (!res.activeRoutine) {
        throw new DomainValidationError('ROUTINE_NOT_FOUND', `Routine '${safeId}' not found.`, 404);
      }
      return {
        routine: res.activeRoutine,
        routines: res.routines,
      };
    }

    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const allRoutines = await this.queryAllBySortPrefix(pk, 'ROUTINE#');

    if (!allRoutines.some(r => r.entityId === safeId)) {
      throw new DomainValidationError('ROUTINE_NOT_FOUND', `Routine '${safeId}' not found.`, 404);
    }

    const nowIso = new Date().toISOString();
    const updatedItems: UserDataItem[] = allRoutines.map(item => {
      const isTarget = item.entityId === safeId;
      return {
        ...item,
        entityType: 'training_routine',
        entityDateKey: `training_routine#${nowIso}#${item.entityId}`,
        payload: {
          ...item.payload,
          id: item.entityId,
          isActive: isTarget,
          isDefault: isTarget,
          updatedAt: nowIso,
        },
        updatedAt: nowIso,
        version: item.version + 1,
      };
    });

    const changedItems = updatedItems.filter((next, idx) => {
      const prev = allRoutines[idx];
      const prevActive = Boolean(prev.payload?.isActive ?? prev.payload?.isDefault);
      const nextActive = Boolean(next.payload?.isActive);
      return prevActive !== nextActive || prev.entityType !== 'training_routine';
    });
    if (changedItems.length > 0) {
      await this.db.insertBatch('UserData', changedItems);
    }

    const activeRoutine =
      updatedItems.find(i => i.entityId === safeId)?.payload ?? updatedItems[0].payload;
    return {
      routine: activeRoutine,
      routines: updatedItems.map(i => i.payload),
    };
  }

  async setDefaultRoutine(actor: AuthoritativeActor, routineId: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.activateWorkoutRoutine(actor, routineId);
    return res.routines;
  }

  async deleteCardioSession(actor: AuthoritativeActor, cardioId: string): Promise<{ deleted: boolean; cardioId: string }> {
    const safeId = validateSafeIdentifier(cardioId, 'cardioId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'CARDIO#');
    const found = all.find(item => item.entityId === safeId);

    if (!found) {
      return { deleted: false, cardioId: safeId };
    }
    const res = await this.db.deleteItem('UserData', { pk, sk: found.sk });
    return { deleted: res.deleted, cardioId: safeId };
  }

  async deleteExecutedWorkout(actor: AuthoritativeActor, workoutId: string): Promise<{ deleted: boolean; workoutId: string }> {
    const safeId = validateSafeIdentifier(workoutId, 'workoutId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'EXECUTED_WORKOUT#');
    const found = all.find(item => item.entityId === safeId);

    if (!found) {
      return { deleted: false, workoutId: safeId };
    }
    const res = await this.db.deleteItem('UserData', { pk, sk: found.sk });
    return { deleted: res.deleted, workoutId: safeId };
  }

  async markNotificationRead(
    actor: AuthoritativeActor,
    notificationId: string,
    patch: Record<string, unknown> = {}
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(notificationId, 'notificationId');
    validateNotificationReadPatch(patch);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'NOTIF#');
    const existing = all.find(item => item.entityId === safeId);

    if (!existing) {
      throw new DomainValidationError('NOTIFICATION_NOT_FOUND', `Notification '${safeId}' not found.`, 404);
    }

    const nextRead = patch.read !== undefined ? Boolean(patch.read) : true;
    const nowIso = new Date().toISOString();
    const nextPayload = { ...existing.payload, id: safeId, read: nextRead };
    const res = await this.db.updateItem<UserDataItem>(
      'UserData',
      { pk, sk: existing.sk },
      { payload: nextPayload, updatedAt: nowIso, version: existing.version + 1 },
      { type: 'equals', attr: 'version', value: existing.version }
    );
    const updateStatus = res.response.update?.[0]?.status ?? res.status;
    if (res.httpStatus !== 200 || updateStatus !== 'Success' || !res.updated || !res.item) {
      throw new DomainValidationError('NOTIFICATION_CONCURRENCY_CONFLICT', 'Concurrent update conflict on notification.', 409);
    }
    return res.item;
  }

  async markAllNotificationsRead(actor: AuthoritativeActor): Promise<{
    notifications: Array<Record<string, unknown>>;
    updatedCount: number;
    batchCalls: number;
    atomicBatch: boolean;
  }> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const allNotifications = await this.queryAllBySortPrefix(pk, 'NOTIF#');

    const nowIso = new Date().toISOString();
    const unread = allNotifications.filter(n => !Boolean(n.payload.read));
    if (unread.length === 0) {
      return {
        notifications: allNotifications.map(n => n.payload),
        updatedCount: 0,
        batchCalls: 0,
        atomicBatch: true,
      };
    }

    const updatedItems: UserDataItem[] = unread.map(item => ({
      ...item,
      payload: { ...item.payload, id: item.entityId, read: true },
      updatedAt: nowIso,
      version: item.version + 1,
    }));

    await this.db.deleteBatch('UserData', updatedItems.map(i => ({ pk: i.pk, sk: i.sk })));
    const ins = await this.db.insertBatch('UserData', updatedItems);
    const updatedMap = new Map(updatedItems.map(i => [i.entityId, i.payload]));

    return {
      notifications: allNotifications.map(n => updatedMap.get(n.entityId) ?? n.payload),
      updatedCount: unread.length,
      batchCalls: ins.batchCalls,
      atomicBatch: ins.batchCalls <= 1,
    };
  }

  async listPersonalFoods(actor: AuthoritativeActor): Promise<UserDataItem[]> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const items = await this.queryAllBySortPrefix(pk, 'FOOD#');
    return items.sort((a, b) =>
      String(a.payload?.name ?? '').localeCompare(String(b.payload?.name ?? ''), 'es')
    );
  }

  async createPersonalFood(
    actor: AuthoritativeActor,
    foodId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(foodId, 'foodId');
    const validated = validateFoodCatalogPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.customFoodSk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (existing) {
      throw new DomainValidationError(
        'FOOD_ALREADY_EXISTS',
        `El alimento personal '${safeId}' ya existe.`,
        409
      );
    }

    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'CUSTOM_FOOD',
      entityId: safeId,
      entityDateKey: `CUSTOM_FOOD#${nowIso}#${safeId}`,
      payload: {
        id: safeId,
        name: validated.name,
        category: validated.category,
        caloriesPer100g: validated.caloriesPer100g,
        proteinPer100g: validated.proteinPer100g,
        carbsPer100g: validated.carbsPer100g,
        fatsPer100g: validated.fatsPer100g,
        origin: 'personal',
        sourceLabel: 'Personal',
        createdAt: nowIso,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async deletePersonalFood(
    actor: AuthoritativeActor,
    foodId: string
  ): Promise<{ deleted: boolean; foodId: string }> {
    const safeId = validateSafeIdentifier(foodId, 'foodId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.customFoodSk(safeId) });
    return { deleted: res.deleted, foodId: safeId };
  }

  async listPersonalExercises(actor: AuthoritativeActor): Promise<UserDataItem[]> {
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const all = await this.queryAllBySortPrefix(pk, 'EXERCISE#');
    return all.sort((a, b) =>
      String(a.payload?.name ?? '').localeCompare(String(b.payload?.name ?? ''), 'es')
    );
  }

  async createPersonalExercise(
    actor: AuthoritativeActor,
    exerciseId: string,
    payload: Record<string, unknown>
  ): Promise<UserDataItem> {
    const safeId = validateSafeIdentifier(exerciseId, 'exerciseId');
    const validated = validateExerciseCatalogPayload(payload);
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const sk = KeyBuilders.customExerciseSk(safeId);
    const existing = await this.db.fetchItem<UserDataItem>('UserData', { pk, sk }, { consistent_read: true });
    if (existing) {
      throw new DomainValidationError(
        'EXERCISE_ALREADY_EXISTS',
        `El ejercicio personal '${safeId}' ya existe.`,
        409
      );
    }

    const nowIso = new Date().toISOString();
    const item: UserDataItem = {
      pk,
      sk,
      uid: actor.catalystUserId,
      entityType: 'CUSTOM_EXERCISE',
      entityId: safeId,
      entityDateKey: `CUSTOM_EXERCISE#${nowIso}#${safeId}`,
      payload: {
        id: safeId,
        name: validated.name,
        muscleSubgroup: validated.muscleSubgroup,
        equipment: validated.equipment,
        trackingMode: validated.trackingMode,
        defaultRestSeconds: validated.defaultRestSeconds,
        technicalNotes: validated.technicalNotes,
        scope: 'personal',
        createdAt: nowIso,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    await this.db.insertItem('UserData', item);
    return item;
  }

  async deletePersonalExercise(
    actor: AuthoritativeActor,
    exerciseId: string
  ): Promise<{ deleted: boolean; exerciseId: string }> {
    const safeId = validateSafeIdentifier(exerciseId, 'exerciseId');
    const pk = KeyBuilders.userPk(actor.catalystUserId);
    const res = await this.db.deleteItem('UserData', { pk, sk: KeyBuilders.customExerciseSk(safeId) });
    return { deleted: res.deleted, exerciseId: safeId };
  }
}
