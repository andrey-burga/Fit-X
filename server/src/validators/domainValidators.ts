/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Server-Side Domain Validators (Replaces firestore.rules)
 *
 * In Zoho Catalyst Clean-Slate, the browser NEVER connects directly to Catalyst NoSQL.
 * Every validation rule from `firestore.rules` (lines 1-358) is enforced authoritatively
 * in the Advanced I/O Function layer before any NoSQL write occurs.
 */

import { assertCatalystItemSize } from '../nosql/cleanSlateEngine.js';
import { MUSCLE_SUBGROUP_ORDER, type MuscleSubgroup } from '../domain/muscleSubgroups.js';
import {
  normalizeExerciseEquipmentLabel,
  VALID_TRACKING_MODES,
  type ExerciseTrackingMode,
} from '../db/exerciseCatalogQueries.js';

export class DomainValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: 400 | 403 | 404 | 409 | 413 = 400
  ) {
    super(message);
    this.name = 'DomainValidationError';
  }
}

export const SAFE_IDENTIFIER_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function validateSafeIdentifier(val: unknown, fieldName: string): string {
  if (typeof val !== 'string') {
    throw new DomainValidationError('INVALID_PATH_PARAMETER', `${fieldName} must be a non-empty string.`, 400);
  }
  const trimmed = val.trim();
  if (!SAFE_IDENTIFIER_RE.test(trimmed) || trimmed === '.' || trimmed.includes('..') || trimmed.includes('#')) {
    throw new DomainValidationError(
      'INVALID_PATH_PARAMETER',
      `Identifier '${fieldName}' contains invalid characters or exceeds 128 chars.`,
      400
    );
  }
  return trimmed;
}

function isNonEmptyString(val: unknown, maxLen = 500): val is string {
  return typeof val === 'string' && val.trim().length > 0 && val.length <= maxLen;
}

function isFiniteNumber(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
}

export function coerceLocaleFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/\s+/g, '').replace(/,/g, '.');
    if (!cleaned) return undefined;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function isSafeAvatarUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed === '') return true;
  if (trimmed.length > 512) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Prevents privilege escalation via self profile update.
 * `role`, `roleVersion`, `accountStatus`, `validAfterSec`, `uid`, `email`, `normalizedEmail`
 * are strictly immutable from athlete endpoints.
 */
export function validateProfileSelfUpdate(payload: Record<string, unknown>): void {
  const forbiddenKeys = [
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
  ];
  for (const k of forbiddenKeys) {
    if (k in payload) {
      throw new DomainValidationError(
        'IMMUTABLE_SECURITY_FIELD',
        `Field '${k}' cannot be modified by client profile update.`,
        403
      );
    }
  }
  if (payload.name !== undefined && !isNonEmptyString(payload.name, 120)) {
    throw new DomainValidationError('INVALID_PROFILE', 'name must be a non-empty string (<=120 chars).');
  }
  if (payload.displayName !== undefined && !isNonEmptyString(payload.displayName, 120)) {
    throw new DomainValidationError('INVALID_PROFILE', 'displayName must be a non-empty string (<=120 chars).');
  }
  if (payload.avatarUrl !== undefined && !isSafeAvatarUrl(payload.avatarUrl)) {
    throw new DomainValidationError(
      'INVALID_PROFILE',
      'avatarUrl must be an empty string or a valid https:// URL (<=512 chars).'
    );
  }
  if (payload.location !== undefined && (typeof payload.location !== 'string' || payload.location.length > 160)) {
    throw new DomainValidationError('INVALID_PROFILE', 'location must be a string (<=160 chars).');
  }
  if (payload.goal !== undefined && !isNonEmptyString(payload.goal, 80)) {
    throw new DomainValidationError('INVALID_PROFILE', 'goal must be a non-empty string (<=80 chars).');
  }
  if (payload.onboardingStep !== undefined && !isFiniteNumber(payload.onboardingStep, 1, 6)) {
    throw new DomainValidationError('INVALID_PROFILE', 'onboardingStep must be between 1 and 6.');
  }
}

export function validateBiometricsPayload(payload: Record<string, unknown>): void {
  if (!isFiniteNumber(payload.weightKg, 20, 350)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'weightKg must be in [20, 350].');
  }
  if (!isFiniteNumber(payload.heightCm, 90, 260)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'heightCm must be in [90, 260].');
  }
  if (!isFiniteNumber(payload.age, 12, 120)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'age must be in [12, 120].');
  }
  if (!isFiniteNumber(payload.bodyFatPct, 2, 70)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'bodyFatPct must be in [2, 70].');
  }
  if (!isFiniteNumber(payload.palFactor, 1.0, 2.5)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'palFactor must be in [1.0, 2.5].');
  }
  if (payload.sex !== undefined && payload.sex !== 'male' && payload.sex !== 'female') {
    throw new DomainValidationError('INVALID_BIOMETRICS', "sex must be 'male' or 'female'.");
  }
  if (payload.targetDeltaKcal !== undefined && !isFiniteNumber(payload.targetDeltaKcal, -2000, 2000)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'targetDeltaKcal must be in [-2000, 2000].');
  }
  if (payload.proteinPerKg !== undefined && !isFiniteNumber(payload.proteinPerKg, 0.5, 4.5)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'proteinPerKg must be in [0.5, 4.5].');
  }
  if (payload.fatPerKg !== undefined && !isFiniteNumber(payload.fatPerKg, 0.3, 3.0)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'fatPerKg must be in [0.3, 3.0].');
  }
  if (payload.bmr !== undefined && !isFiniteNumber(payload.bmr, 500, 10000)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'bmr must be in [500, 10000].');
  }
  if (payload.tdee !== undefined && !isFiniteNumber(payload.tdee, 500, 15000)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'tdee must be in [500, 15000].');
  }
  if (payload.targetCalories !== undefined && !isFiniteNumber(payload.targetCalories, 500, 15000)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'targetCalories must be in [500, 15000].');
  }
  if (payload.dayTypeMacroAdjustments !== undefined) {
    if (
      typeof payload.dayTypeMacroAdjustments !== 'object' ||
      payload.dayTypeMacroAdjustments === null ||
      Array.isArray(payload.dayTypeMacroAdjustments)
    ) {
      throw new DomainValidationError('INVALID_BIOMETRICS', 'dayTypeMacroAdjustments must be an object.');
    }
    const adj = payload.dayTypeMacroAdjustments as Record<string, unknown>;
    for (const key of ['strength', 'longRun'] as const) {
      const entry = adj[key];
      if (entry !== undefined) {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          throw new DomainValidationError('INVALID_BIOMETRICS', `dayTypeMacroAdjustments.${key} must be an object.`);
        }
        const e = entry as Record<string, unknown>;
        if (!isFiniteNumber(e.carbsDeltaG, -300, 400)) {
          throw new DomainValidationError('INVALID_BIOMETRICS', `${key}.carbsDeltaG must be in [-300, 400].`);
        }
        if (!isFiniteNumber(e.fatsDeltaG, -100, 150)) {
          throw new DomainValidationError('INVALID_BIOMETRICS', `${key}.fatsDeltaG must be in [-100, 150].`);
        }
      }
    }
  }
}

export function validatePreferencesPayload(payload: Record<string, unknown>): void {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new DomainValidationError('INVALID_PREFERENCES', 'preferences payload must be an object.');
  }
  assertPayloadSizeBudget(payload);
}

export function validateOnboardingPayload(payload: Record<string, unknown>): void {
  const resolvedName = payload.displayName ?? payload.name;
  if (!isNonEmptyString(resolvedName, 120)) {
    throw new DomainValidationError('INVALID_ONBOARDING', 'displayName is required (<=120 chars).');
  }
  if (!isNonEmptyString(payload.goal, 80)) {
    throw new DomainValidationError('INVALID_ONBOARDING', 'goal is required (<=80 chars).');
  }
  if (typeof payload.biometrics !== 'object' || payload.biometrics === null || Array.isArray(payload.biometrics)) {
    throw new DomainValidationError('INVALID_BIOMETRICS', 'biometrics object is required.');
  }
  if (typeof payload.preferences !== 'object' || payload.preferences === null || Array.isArray(payload.preferences)) {
    throw new DomainValidationError('INVALID_PREFERENCES', 'preferences object is required.');
  }
  validateBiometricsPayload(payload.biometrics as Record<string, unknown>);
  validatePreferencesPayload(payload.preferences as Record<string, unknown>);
}

const VALID_GROCERY_STATUSES = ['pending', 'bought', 'in_pantry', 'completed'] as const;

export function validateGroceryPayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery item name is required.');
  }
  if (payload.quantity !== undefined && !isFiniteNumber(payload.quantity, 0, 100000)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery quantity must be >= 0.');
  }
  if (payload.status !== undefined && !VALID_GROCERY_STATUSES.includes(String(payload.status) as any)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Invalid grocery status.');
  }
}

export function validateGroceryStatusPatch(payload: Record<string, unknown>): void {
  if (payload.status !== undefined && !VALID_GROCERY_STATUSES.includes(String(payload.status) as any)) {
    throw new DomainValidationError(
      'INVALID_GROCERY',
      "Grocery status must be 'pending', 'bought', 'in_pantry', or 'completed'.",
      400
    );
  }
  if (payload.name !== undefined && !isNonEmptyString(payload.name, 200)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery name must be a non-empty string (<=200 chars).', 400);
  }
  if (payload.quantity !== undefined && !isFiniteNumber(payload.quantity, 0, 100000)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery quantity must be a finite number >= 0.', 400);
  }
  if (payload.calculatedQuantity !== undefined && !isFiniteNumber(payload.calculatedQuantity, 0, 100000)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery calculatedQuantity must be a finite number >= 0.', 400);
  }
  if (payload.unit !== undefined && !isNonEmptyString(payload.unit, 40)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery unit must be a non-empty string (<=40 chars).', 400);
  }
  if (payload.department !== undefined && !isNonEmptyString(payload.department, 60)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery department must be a non-empty string.', 400);
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 500)) {
    throw new DomainValidationError('INVALID_GROCERY', 'Grocery notes must be a string (<=500 chars).', 400);
  }
  if (payload.isCustomized !== undefined && typeof payload.isCustomized !== 'boolean') {
    throw new DomainValidationError('INVALID_GROCERY', 'isCustomized must be a boolean.', 400);
  }
}

export function normalizeMealLogInput(payload: Record<string, unknown>): {
  name: unknown;
  kcal: unknown;
  protein: unknown;
  carbs: unknown;
  fat: unknown;
} {
  return {
    name: payload.name ?? payload.title,
    kcal: payload.kcal ?? payload.calories,
    protein: payload.protein,
    carbs: payload.carbs,
    fat: payload.fat ?? payload.fats,
  };
}

const VALID_MEAL_MOMENTS = new Set(['desayuno', 'almuerzo', 'merienda', 'cena', 'snack']);
const VALID_MEAL_STATUSES = new Set(['planned', 'consumed']);
const VALID_MEAL_DAY_PROFILES = new Set(['Base', 'Fuerza', 'Fondo']);
const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function validateOptionalMealStatus(raw: unknown, errorCode: string, contextLabel: string): void {
  if (raw === undefined) return;
  if (typeof raw !== 'string' || !VALID_MEAL_STATUSES.has(raw)) {
    throw new DomainValidationError(errorCode, `${contextLabel} must be 'planned' or 'consumed'.`);
  }
}

function validateOptionalMealDayProfile(raw: unknown, errorCode: string, contextLabel: string): void {
  if (raw === undefined) return;
  if (typeof raw !== 'string' || !VALID_MEAL_DAY_PROFILES.has(raw)) {
    throw new DomainValidationError(errorCode, `${contextLabel} must be 'Base', 'Fuerza', or 'Fondo'.`);
  }
}

function validateOptionalMealRecurrence(raw: unknown, errorCode: string, contextLabel: string): void {
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainValidationError(errorCode, `${contextLabel} must be an object.`);
  }
  const rec = raw as Record<string, unknown>;
  if (rec.type === 'once') {
    if (!isNonEmptyString(rec.date, 20) || !ISO_DATE_ONLY_RE.test(rec.date)) {
      throw new DomainValidationError(errorCode, `${contextLabel}.date must match YYYY-MM-DD.`);
    }
    return;
  }
  if (rec.type === 'weekdays') {
    if (!Array.isArray(rec.days) || rec.days.length === 0 || rec.days.length > 7) {
      throw new DomainValidationError(errorCode, `${contextLabel}.days must be a non-empty array of up to 7 weekdays.`);
    }
    for (const d of rec.days) {
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6) {
        throw new DomainValidationError(errorCode, `${contextLabel}.days entries must be integers in [0, 6].`);
      }
    }
    return;
  }
  if (rec.type === 'day_profile') {
    if (!Array.isArray(rec.profiles) || rec.profiles.length === 0 || rec.profiles.length > 3) {
      throw new DomainValidationError(errorCode, `${contextLabel}.profiles must be a non-empty array of up to 3 profiles.`);
    }
    for (const p of rec.profiles) {
      if (typeof p !== 'string' || !VALID_MEAL_DAY_PROFILES.has(p)) {
        throw new DomainValidationError(errorCode, `${contextLabel}.profiles entries must be 'Base', 'Fuerza', or 'Fondo'.`);
      }
    }
    return;
  }
  throw new DomainValidationError(errorCode, `${contextLabel}.type must be 'once', 'weekdays', or 'day_profile'.`);
}

export function validateMealLogPayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.dateTime, 40) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(payload.dateTime)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'dateTime must match YYYY-MM-DDTHH:mm format.');
  }
  const normalized = normalizeMealLogInput(payload);
  if (!isNonEmptyString(normalized.name, 200)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'Meal name (or title) is required.');
  }
  if (!isFiniteNumber(normalized.kcal, 0, 10000)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'kcal (or calories) must be in [0, 10000].');
  }
  if (
    !isFiniteNumber(normalized.protein, 0, 1000) ||
    !isFiniteNumber(normalized.carbs, 0, 1500) ||
    !isFiniteNumber(normalized.fat, 0, 1000)
  ) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'Macronutrients out of valid bounds.');
  }
  if (payload.moment !== undefined && !VALID_MEAL_MOMENTS.has(String(payload.moment))) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'Invalid meal moment.');
  }
  if (payload.portion !== undefined && (typeof payload.portion !== 'string' || payload.portion.length > 120)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'portion must be <= 120 characters.');
  }
  if (payload.description !== undefined && (typeof payload.description !== 'string' || payload.description.length > 1000)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'description must be <= 1000 characters.');
  }
  if (payload.grams !== undefined && !isFiniteNumber(payload.grams, 0, 10000)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'grams must be in [0, 10000].');
  }
  if (payload.fiber !== undefined && !isFiniteNumber(payload.fiber, 0, 500)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'fiber must be in [0, 500].');
  }
  if (payload.foodId !== undefined && (typeof payload.foodId !== 'string' || payload.foodId.length > 128)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'foodId must be <= 128 characters.');
  }
  validateOptionalMealRecurrence(payload.recurrence, 'INVALID_MEAL_LOG', 'recurrence');
  validateOptionalMealStatus(payload.status, 'INVALID_MEAL_LOG', 'status');
  if (payload.sourceRuleId !== undefined && (typeof payload.sourceRuleId !== 'string' || payload.sourceRuleId.length > 128)) {
    throw new DomainValidationError('INVALID_MEAL_LOG', 'sourceRuleId must be <= 128 characters.');
  }
  assertPayloadSizeBudget(payload);
}

export function validateDailyLogPayload(payload: Record<string, unknown>): void {
  if (payload.date !== undefined && (!isNonEmptyString(payload.date, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date))) {
    throw new DomainValidationError('INVALID_DAILY_LOG', 'date must match YYYY-MM-DD.');
  }
  if (payload.waterLiters !== undefined && !isFiniteNumber(payload.waterLiters, 0, 20)) {
    throw new DomainValidationError('INVALID_DAILY_LOG', 'waterLiters must be in [0, 20].');
  }
  if (payload.fastingDeclared !== undefined && typeof payload.fastingDeclared !== 'boolean') {
    throw new DomainValidationError('INVALID_DAILY_LOG', 'fastingDeclared must be a boolean.');
  }
  if (
    payload.dayType !== undefined &&
    payload.dayType !== 'base' &&
    payload.dayType !== 'strength' &&
    payload.dayType !== 'long_run'
  ) {
    throw new DomainValidationError('INVALID_DAILY_LOG', "dayType must be 'base', 'strength', or 'long_run'.");
  }
  validateOptionalMealDayProfile(payload.dayProfile, 'INVALID_DAILY_LOG', 'dayProfile');
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 1000)) {
    throw new DomainValidationError('INVALID_DAILY_LOG', 'notes must be <= 1000 characters.');
  }
  assertPayloadSizeBudget(payload);
}

export function validateBiometricLogPayload(payload: Record<string, unknown>): void {
  if (payload.date !== undefined && (!isNonEmptyString(payload.date, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date))) {
    throw new DomainValidationError('INVALID_BIOMETRIC_LOG', 'date must match YYYY-MM-DD.');
  }
  if (!isFiniteNumber(payload.weightKg, 20, 350)) {
    throw new DomainValidationError('INVALID_BIOMETRIC_LOG', 'weightKg must be in [20, 350].');
  }
  if (payload.bodyFatPct !== undefined && payload.bodyFatPct !== null && !isFiniteNumber(payload.bodyFatPct, 2, 70)) {
    throw new DomainValidationError('INVALID_BIOMETRIC_LOG', 'bodyFatPct must be in [2, 70].');
  }
  if (payload.heightCm !== undefined && payload.heightCm !== null && !isFiniteNumber(payload.heightCm, 90, 260)) {
    throw new DomainValidationError('INVALID_BIOMETRIC_LOG', 'heightCm must be in [90, 260].');
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 500)) {
    throw new DomainValidationError('INVALID_BIOMETRIC_LOG', 'notes must be <= 500 characters.');
  }
  assertPayloadSizeBudget(payload);
}

export function validateCardioPayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.date, 40) || !/^\d{4}-\d{2}-\d{2}/.test(payload.date)) {
    throw new DomainValidationError('INVALID_CARDIO', 'Cardio date (YYYY-MM-DD) is required.');
  }
  const hasDurationSeconds = payload.durationSeconds !== undefined && isFiniteNumber(payload.durationSeconds, 10, 36000);
  if (payload.durationMinutes === undefined && !hasDurationSeconds) {
    throw new DomainValidationError('INVALID_CARDIO', 'durationMinutes or durationSeconds is required.');
  }
  if (payload.durationMinutes !== undefined && !isFiniteNumber(payload.durationMinutes, 0.1, 600)) {
    throw new DomainValidationError('INVALID_CARDIO', 'durationMinutes must be in [0.1, 600].');
  }
  if (payload.durationSeconds !== undefined && !isFiniteNumber(payload.durationSeconds, 10, 36000)) {
    throw new DomainValidationError('INVALID_CARDIO', 'durationSeconds must be in [10, 36000].');
  }
  if (payload.distanceKm !== undefined && !isFiniteNumber(payload.distanceKm, 0, 300)) {
    throw new DomainValidationError('INVALID_CARDIO', 'distanceKm must be in [0, 300].');
  }
  if (payload.paceSecPerKm !== undefined && !isFiniteNumber(payload.paceSecPerKm, 60, 2400)) {
    throw new DomainValidationError('INVALID_CARDIO', 'paceSecPerKm must be in [60, 2400].');
  }
  if (payload.rpe !== undefined && !isFiniteNumber(payload.rpe, 1, 10)) {
    throw new DomainValidationError('INVALID_CARDIO', 'rpe must be in [1, 10].');
  }
  if (payload.rounds !== undefined && !isFiniteNumber(payload.rounds, 1, 200)) {
    throw new DomainValidationError('INVALID_CARDIO', 'rounds must be in [1, 200].');
  }
  if (payload.modality !== undefined && !['running', 'walk', 'hiit'].includes(String(payload.modality))) {
    throw new DomainValidationError('INVALID_CARDIO', 'modality must be running, walk, or hiit.');
  }
  if (payload.sessionType !== undefined && typeof payload.sessionType === 'string' && payload.sessionType.length > 60) {
    throw new DomainValidationError('INVALID_CARDIO', 'sessionType exceeds maximum length.');
  }
  if (payload.notes !== undefined && typeof payload.notes === 'string' && payload.notes.length > 1000) {
    throw new DomainValidationError('INVALID_CARDIO', 'notes exceeds maximum length.');
  }
  const avgHr = payload.avgHeartRate ?? payload.avgHr;
  if (avgHr !== undefined && !isFiniteNumber(avgHr, 35, 240)) {
    throw new DomainValidationError('INVALID_CARDIO', 'avgHeartRate must be in [35, 240].');
  }
  const maxHr = payload.maxHeartRate ?? payload.maxHr;
  if (maxHr !== undefined && !isFiniteNumber(maxHr, 40, 250)) {
    throw new DomainValidationError('INVALID_CARDIO', 'maxHeartRate must be in [40, 250].');
  }
  if (payload.zone2Minutes !== undefined && !isFiniteNumber(payload.zone2Minutes, 0, 600)) {
    throw new DomainValidationError('INVALID_CARDIO', 'zone2Minutes must be in [0, 600].');
  }
  if (payload.zone2Percentage !== undefined && !isFiniteNumber(payload.zone2Percentage, 0, 100)) {
    throw new DomainValidationError('INVALID_CARDIO', 'zone2Percentage must be in [0, 100].');
  }
  if (payload.caloriesBurned !== undefined && !isFiniteNumber(payload.caloriesBurned, 0, 10000)) {
    throw new DomainValidationError('INVALID_CARDIO', 'caloriesBurned must be in [0, 10000].');
  }
  assertPayloadSizeBudget(payload);
}

export function validateNotificationPayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.title, 200) || !isNonEmptyString(payload.message, 1000)) {
    throw new DomainValidationError('INVALID_NOTIFICATION', 'Notification title and message are required.');
  }
}

export function validateNotificationReadPatch(payload: Record<string, unknown>): void {
  if (payload.read !== undefined && typeof payload.read !== 'boolean') {
    throw new DomainValidationError('INVALID_NOTIFICATION', 'read must be a boolean.', 400);
  }
}

export function validateRecipePayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new DomainValidationError('INVALID_RECIPE', 'Recipe name is required (<=200 chars).');
  }
  if (payload.description !== undefined && (typeof payload.description !== 'string' || payload.description.length > 1000)) {
    throw new DomainValidationError('INVALID_RECIPE', 'Recipe description must be <= 1000 chars.');
  }
  if (payload.instructions !== undefined && (typeof payload.instructions !== 'string' || payload.instructions.length > 4000)) {
    throw new DomainValidationError('INVALID_RECIPE', 'Recipe instructions must be <= 4000 chars.');
  }
  if (payload.suggestedMoment !== undefined && !VALID_MEAL_MOMENTS.has(String(payload.suggestedMoment))) {
    throw new DomainValidationError('INVALID_RECIPE', 'Invalid suggestedMoment.');
  }
  if (payload.servings !== undefined) {
    const s = coerceLocaleFiniteNumber(payload.servings);
    if (s === undefined || s < 1 || s > 50) {
      throw new DomainValidationError('INVALID_RECIPE', 'Recipe servings must be in [1, 50].');
    }
  }
  if (payload.prepTimeMinutes !== undefined) {
    const p = coerceLocaleFiniteNumber(payload.prepTimeMinutes);
    if (p === undefined || p < 1 || p > 600) {
      throw new DomainValidationError('INVALID_RECIPE', 'Recipe prepTimeMinutes must be in [1, 600].');
    }
  }
  if (payload.imageUrl !== undefined && payload.imageUrl !== null && payload.imageUrl !== '') {
    if (typeof payload.imageUrl !== 'string' || payload.imageUrl.length > 1024) {
      throw new DomainValidationError('INVALID_RECIPE', 'Recipe imageUrl exceeds 1024 chars.');
    }
    try {
      const parsed = new URL(payload.imageUrl.trim());
      if (parsed.protocol !== 'https:') {
        throw new Error('non-https');
      }
    } catch {
      throw new DomainValidationError('INVALID_RECIPE', 'Recipe imageUrl must be a valid https:// URL.');
    }
  }
  if (!Array.isArray(payload.ingredients) || payload.ingredients.length === 0 || payload.ingredients.length > 60) {
    throw new DomainValidationError('INVALID_RECIPE', 'Recipe ingredients must be an array with 1 to 60 items.');
  }
  for (let i = 0; i < payload.ingredients.length; i++) {
    const rawIng = payload.ingredients[i];
    if (!rawIng || typeof rawIng !== 'object' || Array.isArray(rawIng)) {
      throw new DomainValidationError('INVALID_RECIPE', `Ingredient #${i + 1} must be an object.`);
    }
    const ing = rawIng as Record<string, unknown>;
    if (!isNonEmptyString(ing.foodName, 200)) {
      throw new DomainValidationError('INVALID_RECIPE', `Ingredient #${i + 1} requires foodName.`);
    }
    const grams = coerceLocaleFiniteNumber(ing.grams);
    if (grams === undefined || grams <= 0 || grams > 20000) {
      throw new DomainValidationError('INVALID_RECIPE', `Ingredient #${i + 1} grams must be in (0, 20000].`);
    }
    const nut = (ing.nutrients && typeof ing.nutrients === 'object' ? ing.nutrients : ing) as Record<string, unknown>;
    const cal = coerceLocaleFiniteNumber(nut.calories ?? ing.calories ?? 0);
    const pro = coerceLocaleFiniteNumber(nut.protein ?? ing.protein ?? 0);
    const carb = coerceLocaleFiniteNumber(nut.carbs ?? ing.carbs ?? 0);
    const fat = coerceLocaleFiniteNumber(nut.fats ?? nut.fat ?? ing.fat ?? ing.fats ?? 0);
    if (
      cal === undefined || cal < 0 || cal > 20000 ||
      pro === undefined || pro < 0 || pro > 3000 ||
      carb === undefined || carb < 0 || carb > 3000 ||
      fat === undefined || fat < 0 || fat > 3000
    ) {
      throw new DomainValidationError('INVALID_RECIPE', `Ingredient #${i + 1} macros out of valid bounds.`);
    }
  }
  if (payload.totalNutrients !== undefined) {
    if (!payload.totalNutrients || typeof payload.totalNutrients !== 'object' || Array.isArray(payload.totalNutrients)) {
      throw new DomainValidationError('INVALID_RECIPE', 'totalNutrients must be an object.');
    }
    const tot = payload.totalNutrients as Record<string, unknown>;
    const cal = coerceLocaleFiniteNumber(tot.calories ?? 0);
    const pro = coerceLocaleFiniteNumber(tot.protein ?? 0);
    const carb = coerceLocaleFiniteNumber(tot.carbs ?? 0);
    const fat = coerceLocaleFiniteNumber(tot.fats ?? tot.fat ?? 0);
    if (
      cal === undefined || cal < 0 || cal > 50000 ||
      pro === undefined || pro < 0 || pro > 5000 ||
      carb === undefined || carb < 0 || carb > 5000 ||
      fat === undefined || fat < 0 || fat > 5000
    ) {
      throw new DomainValidationError('INVALID_RECIPE', 'totalNutrients out of valid bounds.');
    }
  }
  assertPayloadSizeBudget(payload);
}

export function validateMealPlanPayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.weekStart, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.weekStart)) {
    throw new DomainValidationError('INVALID_MEAL_PLAN', 'weekStart must match YYYY-MM-DD.');
  }
  if (typeof payload.days !== 'object' || payload.days === null || Array.isArray(payload.days)) {
    throw new DomainValidationError('INVALID_MEAL_PLAN', 'mealPlan days map is required.');
  }
  const dayEntries = Object.entries(payload.days as Record<string, unknown>);
  if (dayEntries.length > 14) {
    throw new DomainValidationError('INVALID_MEAL_PLAN', 'mealPlan days map cannot exceed 14 entries.');
  }
  for (const [dateKey, rawDay] of dayEntries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new DomainValidationError('INVALID_MEAL_PLAN', `Invalid day key '${dateKey}'. Expected YYYY-MM-DD.`);
    }
    if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
      throw new DomainValidationError('INVALID_MEAL_PLAN', `Day '${dateKey}' must be an object.`);
    }
    const dayObj = rawDay as Record<string, unknown>;
    validateOptionalMealDayProfile(dayObj.dayProfile, 'INVALID_MEAL_PLAN', `Day '${dateKey}' dayProfile`);
    if (dayObj.meals !== undefined) {
      if (typeof dayObj.meals !== 'object' || dayObj.meals === null || Array.isArray(dayObj.meals)) {
        throw new DomainValidationError('INVALID_MEAL_PLAN', `Day '${dateKey}' meals must be an object.`);
      }
      for (const [momentKey, rawSlot] of Object.entries(dayObj.meals as Record<string, unknown>)) {
        if (!rawSlot) continue;
        if (!VALID_MEAL_MOMENTS.has(momentKey)) {
          throw new DomainValidationError('INVALID_MEAL_PLAN', `Invalid meal moment '${momentKey}'.`);
        }
        if (typeof rawSlot !== 'object' || Array.isArray(rawSlot)) {
          throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' on '${dateKey}' must be an object.`);
        }
        const slot = rawSlot as Record<string, unknown>;
        validateOptionalMealRecurrence(slot.recurrence, 'INVALID_MEAL_PLAN', `Slot '${momentKey}' recurrence`);
        validateOptionalMealStatus(slot.status, 'INVALID_MEAL_PLAN', `Slot '${momentKey}' status`);
        if (slot.sourceRuleId !== undefined && (typeof slot.sourceRuleId !== 'string' || slot.sourceRuleId.length > 128)) {
          throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' sourceRuleId must be <= 128 characters.`);
        }
        if (slot.items !== undefined) {
          if (!Array.isArray(slot.items) || slot.items.length === 0 || slot.items.length > 30) {
            throw new DomainValidationError(
              'INVALID_MEAL_PLAN',
              `Slot '${momentKey}' items must be a non-empty array with at most 30 entries.`
            );
          }
          for (const rawItem of slot.items) {
            if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
              throw new DomainValidationError('INVALID_MEAL_PLAN', `Each item in '${momentKey}' must be an object.`);
            }
            const item = rawItem as Record<string, unknown>;
            if (!isNonEmptyString(item.id, 128)) {
              throw new DomainValidationError('INVALID_MEAL_PLAN', `Each item in '${momentKey}' requires a valid id.`);
            }
            validateOptionalMealRecurrence(item.recurrence, 'INVALID_MEAL_PLAN', `Item in '${momentKey}' recurrence`);
            validateOptionalMealStatus(item.status, 'INVALID_MEAL_PLAN', `Item in '${momentKey}' status`);
            if (item.sourceRuleId !== undefined && (typeof item.sourceRuleId !== 'string' || item.sourceRuleId.length > 128)) {
              throw new DomainValidationError('INVALID_MEAL_PLAN', `Item in '${momentKey}' sourceRuleId must be <= 128 characters.`);
            }
            if (item.kind === 'recipe') {
              if (!isNonEmptyString(item.recipeId, 128)) {
                throw new DomainValidationError('INVALID_MEAL_PLAN', `Recipe item in '${momentKey}' requires recipeId.`);
              }
              const portions = coerceLocaleFiniteNumber(item.portions ?? 1);
              if (portions === undefined || portions <= 0 || portions > 20) {
                throw new DomainValidationError('INVALID_MEAL_PLAN', `Recipe portions in '${momentKey}' must be in (0, 20].`);
              }
              if (item.recipeName !== undefined && (typeof item.recipeName !== 'string' || item.recipeName.length > 200)) {
                throw new DomainValidationError('INVALID_MEAL_PLAN', `Recipe name in '${momentKey}' is too long.`);
              }
            } else if (item.kind === 'food') {
              if (!isNonEmptyString(item.foodId, 128) || !isNonEmptyString(item.foodName, 200)) {
                throw new DomainValidationError('INVALID_MEAL_PLAN', `Food item in '${momentKey}' requires foodId and foodName.`);
              }
              const grams = coerceLocaleFiniteNumber(item.grams);
              const calories = coerceLocaleFiniteNumber(item.calories);
              const proteinG = coerceLocaleFiniteNumber(item.proteinG);
              const carbsG = coerceLocaleFiniteNumber(item.carbsG);
              const fatsG = coerceLocaleFiniteNumber(item.fatsG);
              if (
                grams === undefined || grams <= 0 || grams > 20000 ||
                calories === undefined || calories < 0 || calories > 50000 ||
                proteinG === undefined || proteinG < 0 || proteinG > 5000 ||
                carbsG === undefined || carbsG < 0 || carbsG > 5000 ||
                fatsG === undefined || fatsG < 0 || fatsG > 5000
              ) {
                throw new DomainValidationError('INVALID_MEAL_PLAN', `Food item macros/grams out of valid bounds in '${momentKey}'.`);
              }
            } else {
              throw new DomainValidationError('INVALID_MEAL_PLAN', `Item kind in '${momentKey}' must be 'recipe' or 'food'.`);
            }
          }
          if (slot.recipeName !== undefined && (typeof slot.recipeName !== 'string' || slot.recipeName.length > 400)) {
            throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' summary name is too long.`);
          }
          if (slot.servings !== undefined) {
            const servings = coerceLocaleFiniteNumber(slot.servings);
            if (servings === undefined || servings <= 0 || servings > 20) {
              throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' servings must be in (0, 20].`);
            }
          }
        } else {
          if (!isNonEmptyString(slot.recipeId, 128) || !isNonEmptyString(slot.recipeName, 200)) {
            throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' requires recipeId and recipeName.`);
          }
          const servings = coerceLocaleFiniteNumber(slot.servings ?? 1);
          if (servings === undefined || servings <= 0 || servings > 20) {
            throw new DomainValidationError('INVALID_MEAL_PLAN', `Slot '${momentKey}' servings must be in (0, 20].`);
          }
        }
      }
    }
  }
  assertPayloadSizeBudget(payload);
}

const VALID_MESOCYCLE_GOALS = new Set(['hypertrophy', 'strength', 'cut_maintenance', 'recomp']);
const VALID_MESOCYCLE_STATUSES = new Set(['active', 'completed', 'paused']);
const VALID_MESOCYCLE_DURATIONS = new Set([4, 5, 6, 8]);

export function validateMesocyclePayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 120)) {
    throw new DomainValidationError('INVALID_MESOCYCLE', 'Mesocycle name is required (<= 120 chars).');
  }
  if (!VALID_MESOCYCLE_GOALS.has(String(payload.goal))) {
    throw new DomainValidationError(
      'INVALID_MESOCYCLE',
      "Mesocycle goal must be 'hypertrophy', 'strength', 'cut_maintenance', or 'recomp'."
    );
  }
  if (!isNonEmptyString(payload.startDate, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.startDate))) {
    throw new DomainValidationError('INVALID_MESOCYCLE', 'startDate must match YYYY-MM-DD.');
  }
  const duration = Number(payload.durationWeeks);
  if (!Number.isInteger(duration) || !VALID_MESOCYCLE_DURATIONS.has(duration)) {
    throw new DomainValidationError('INVALID_MESOCYCLE', 'durationWeeks must be 4, 5, 6, or 8.');
  }
  if (!VALID_MESOCYCLE_STATUSES.has(String(payload.status))) {
    throw new DomainValidationError('INVALID_MESOCYCLE', "status must be 'active', 'completed', or 'paused'.");
  }
  if (payload.routineId !== undefined && payload.routineId !== null && payload.routineId !== '') {
    validateSafeIdentifier(payload.routineId, 'routineId');
  }
  if (payload.isDeloadWeek !== undefined && typeof payload.isDeloadWeek !== 'boolean') {
    throw new DomainValidationError('INVALID_MESOCYCLE', 'isDeloadWeek must be a boolean.');
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 1000)) {
    throw new DomainValidationError('INVALID_MESOCYCLE', 'notes must be <= 1000 characters.');
  }
  assertPayloadSizeBudget(payload);
}

const VALID_ROUTINE_GOALS = new Set(['hipertrofia', 'fuerza', 'recomposicion', 'resistencia']);

export function validateWorkoutRoutinePayload(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new DomainValidationError('INVALID_ROUTINE', 'Routine name is required.');
  }
  if (payload.description !== undefined && (typeof payload.description !== 'string' || payload.description.length > 2000)) {
    throw new DomainValidationError('INVALID_ROUTINE', 'Routine description must be <= 2000 characters.');
  }
  if (payload.goal !== undefined && !VALID_ROUTINE_GOALS.has(String(payload.goal))) {
    throw new DomainValidationError(
      'INVALID_ROUTINE',
      "Routine goal must be 'hipertrofia', 'fuerza', 'recomposicion', or 'resistencia'."
    );
  }
  if (payload.frequencyDays !== undefined && !isFiniteNumber(payload.frequencyDays, 1, 14)) {
    throw new DomainValidationError('INVALID_ROUTINE', 'frequencyDays must be in [1, 14].');
  }
  if (payload.isActive !== undefined && typeof payload.isActive !== 'boolean') {
    throw new DomainValidationError('INVALID_ROUTINE', 'isActive must be a boolean.');
  }
  if (payload.isDefault !== undefined && typeof payload.isDefault !== 'boolean') {
    throw new DomainValidationError('INVALID_ROUTINE', 'isDefault must be a boolean.');
  }
  if (payload.sourceTemplateId !== undefined && typeof payload.sourceTemplateId !== 'string') {
    throw new DomainValidationError('INVALID_ROUTINE', 'sourceTemplateId must be a string.');
  }
  if (payload.days !== undefined) {
    if (!Array.isArray(payload.days) || payload.days.length > 14) {
      throw new DomainValidationError('INVALID_ROUTINE', 'Routine days must be an array of at most 14 days.');
    }
    for (const rawDay of payload.days) {
      if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
        throw new DomainValidationError('INVALID_ROUTINE', 'Each routine day must be an object.');
      }
      const day = rawDay as Record<string, unknown>;
      if (!isNonEmptyString(day.id, 120) || !isNonEmptyString(day.name, 200)) {
        throw new DomainValidationError('INVALID_ROUTINE', 'Each routine day requires id and name.');
      }
      if (day.isRestDay !== undefined && typeof day.isRestDay !== 'boolean') {
        throw new DomainValidationError('INVALID_ROUTINE', 'day.isRestDay must be a boolean.');
      }
      if (!Array.isArray(day.exercises) || day.exercises.length > 40) {
        throw new DomainValidationError('INVALID_ROUTINE', 'Each day exercises must be an array (<= 40).');
      }
      for (const rawEx of day.exercises) {
        if (!rawEx || typeof rawEx !== 'object' || Array.isArray(rawEx)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Each planned exercise must be an object.');
        }
        const ex = rawEx as Record<string, unknown>;
        if (!isNonEmptyString(ex.exerciseId, 128)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Each planned exercise requires exerciseId.');
        }
        if (!isFiniteNumber(ex.sets, 1, 30)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise sets must be in [1, 30].');
        }
        if (!isFiniteNumber(ex.repsMin, 1, 200) || !isFiniteNumber(ex.repsMax, 1, 200)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise repsMin and repsMax must be in [1, 200].');
        }
        if (Number(ex.repsMax) < Number(ex.repsMin)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise repsMax must be >= repsMin.');
        }
        if (!isFiniteNumber(ex.restSeconds, 0, 900)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise restSeconds must be in [0, 900].');
        }
        if (ex.targetRir !== undefined && !isFiniteNumber(ex.targetRir, 0, 10)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise targetRir must be in [0, 10].');
        }
        if (ex.targetWeightKg !== undefined && !isFiniteNumber(ex.targetWeightKg, 0, 1000)) {
          throw new DomainValidationError('INVALID_ROUTINE', 'Exercise targetWeightKg must be in [0, 1000].');
        }
      }
    }
  }
  assertPayloadSizeBudget(payload);
}

/**
 * Mirrors firestore.rules `isValidExecutedWorkout`:
 * - Status must be 'in_progress' | 'completed' | 'abandoned'.
 * - Terminal states ('completed' or 'abandoned') are immutable once persisted.
 */
export function validateExecutedWorkoutCreate(payload: Record<string, unknown>): void {
  const status = String(payload.status || '');
  if (!['in_progress', 'completed', 'abandoned'].includes(status)) {
    throw new DomainValidationError('INVALID_WORKOUT_STATUS', `Invalid executedWorkout status '${status}'.`);
  }
  if (!isNonEmptyString(payload.startedAt, 40)) {
    throw new DomainValidationError('INVALID_WORKOUT', 'startedAt ISO timestamp is required.');
  }
  if (!Array.isArray(payload.exercisesSnapshot)) {
    throw new DomainValidationError('INVALID_WORKOUT', 'exercisesSnapshot must be an array.');
  }
  assertPayloadSizeBudget(payload);
}

export function validateWorkoutCompleteSummary(summaryPatch: Record<string, unknown>): void {
  if (summaryPatch.durationSeconds !== undefined && !isFiniteNumber(summaryPatch.durationSeconds, 0, 86400)) {
    throw new DomainValidationError('INVALID_WORKOUT', 'durationSeconds must be in [0, 86400].', 400);
  }
  if (summaryPatch.sessionRpe !== undefined && !isFiniteNumber(summaryPatch.sessionRpe, 1, 10)) {
    throw new DomainValidationError('INVALID_WORKOUT', 'sessionRpe must be in [1, 10].', 400);
  }
  if (summaryPatch.notes !== undefined && (typeof summaryPatch.notes !== 'string' || summaryPatch.notes.length > 2000)) {
    throw new DomainValidationError('INVALID_WORKOUT', 'notes must be a string (<=2000 chars).', 400);
  }
}

export function assertExecutedWorkoutMutable(existingStatus: string): void {
  if (existingStatus !== 'in_progress') {
    throw new DomainValidationError(
      'WORKOUT_TERMINAL_IMMUTABLE',
      `ExecutedWorkout in terminal state '${existingStatus}' cannot be modified or accept new sets.`,
      409
    );
  }
}

const VALID_WORKOUT_SET_TYPES = ['warmup', 'effective', 'dropset', 'failure'] as const;

/**
 * Mirrors firestore.rules `isValidWorkoutSession` + `isLinkedWorkoutActive`:
 * Every workout set MUST link to an existing `executedWorkoutId` owned by the same user
 * whose status is currently `'in_progress'`.
 */
export function validateWorkoutSetPayload(
  payload: Record<string, unknown>,
  parentExecutedWorkoutStatus: string | null
): void {
  if (!isNonEmptyString(payload.executedWorkoutId, 120)) {
    throw new DomainValidationError('MISSING_PARENT_WORKOUT', 'executedWorkoutId is mandatory for workout sets.');
  }
  if (parentExecutedWorkoutStatus === null) {
    throw new DomainValidationError(
      'PARENT_WORKOUT_NOT_FOUND',
      `Linked executedWorkout '${payload.executedWorkoutId}' does not exist in user partition.`,
      409
    );
  }
  if (parentExecutedWorkoutStatus !== 'in_progress') {
    throw new DomainValidationError(
      'PARENT_WORKOUT_NOT_ACTIVE',
      `Cannot mutate sets when linked executedWorkout has status '${parentExecutedWorkoutStatus}'.`,
      409
    );
  }
  if (!isNonEmptyString(payload.exerciseId, 120) || !isNonEmptyString(payload.exerciseName, 200)) {
    throw new DomainValidationError('INVALID_WORKOUT_SET', 'exerciseId and exerciseName are required.');
  }
  if (payload.type !== undefined && !VALID_WORKOUT_SET_TYPES.includes(String(payload.type) as any)) {
    throw new DomainValidationError(
      'INVALID_WORKOUT_SET',
      "Workout set type must be 'warmup', 'effective', 'dropset', or 'failure'."
    );
  }
  if (payload.completed !== undefined && typeof payload.completed !== 'boolean') {
    throw new DomainValidationError('INVALID_WORKOUT_SET', 'completed must be a boolean.');
  }
  if (!isFiniteNumber(payload.weightKg, 0, 1000)) {
    throw new DomainValidationError('INVALID_WORKOUT_SET', 'weightKg must be in [0, 1000].');
  }
  if (!isFiniteNumber(payload.reps, 0, 1000)) {
    throw new DomainValidationError('INVALID_WORKOUT_SET', 'reps must be in [0, 1000].');
  }
  if (!isFiniteNumber(payload.rir, 0, 10)) {
    throw new DomainValidationError('INVALID_WORKOUT_SET', 'rir must be in [0, 10].');
  }
}

const VALID_HYBRID_FOOD_CATEGORIES = new Set([
  'Proteínas',
  'Carbohidratos',
  'Grasas',
  'Frutas y Verduras',
  'Lácteos',
  'Otros',
]);

export interface ValidatedFoodPayload {
  name: string;
  category: 'Proteínas' | 'Carbohidratos' | 'Grasas' | 'Frutas y Verduras' | 'Lácteos' | 'Otros';
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
  sourceLabel?: string;
}

export function validateFoodCatalogPayload(payload: Record<string, unknown>): ValidatedFoodPayload {
  const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (rawName.length < 2 || rawName.length > 160) {
    throw new DomainValidationError(
      'INVALID_FOOD_ITEM',
      'El nombre del alimento debe tener entre 2 y 160 caracteres.',
      400
    );
  }

  const rawCategory = typeof payload.category === 'string' ? payload.category.trim() : '';
  if (!VALID_HYBRID_FOOD_CATEGORIES.has(rawCategory)) {
    throw new DomainValidationError(
      'INVALID_FOOD_CATEGORY',
      "La categoría debe ser 'Proteínas', 'Carbohidratos', 'Grasas', 'Frutas y Verduras', 'Lácteos' u 'Otros'.",
      400
    );
  }

  const calories = coerceLocaleFiniteNumber(payload.caloriesPer100g);
  if (calories === undefined || calories < 0 || calories > 1200) {
    throw new DomainValidationError(
      'INVALID_FOOD_MACROS',
      'caloriesPer100g debe ser un número válido entre 0 y 1200 kcal por 100g.',
      400
    );
  }

  const protein = coerceLocaleFiniteNumber(payload.proteinPer100g);
  if (protein === undefined || protein < 0 || protein > 100) {
    throw new DomainValidationError(
      'INVALID_FOOD_MACROS',
      'proteinPer100g debe ser un número válido entre 0 y 100 g por 100g.',
      400
    );
  }

  const carbs = coerceLocaleFiniteNumber(payload.carbsPer100g);
  if (carbs === undefined || carbs < 0 || carbs > 100) {
    throw new DomainValidationError(
      'INVALID_FOOD_MACROS',
      'carbsPer100g debe ser un número válido entre 0 y 100 g por 100g.',
      400
    );
  }

  const fats = coerceLocaleFiniteNumber(payload.fatsPer100g);
  if (fats === undefined || fats < 0 || fats > 100) {
    throw new DomainValidationError(
      'INVALID_FOOD_MACROS',
      'fatsPer100g debe ser un número válido entre 0 y 100 g por 100g.',
      400
    );
  }

  let sourceLabel: string | undefined;
  if (payload.sourceLabel !== undefined && payload.sourceLabel !== null) {
    if (typeof payload.sourceLabel !== 'string' || payload.sourceLabel.trim().length > 80) {
      throw new DomainValidationError(
        'INVALID_FOOD_ITEM',
        'sourceLabel no puede superar 80 caracteres.',
        400
      );
    }
    const trimmed = payload.sourceLabel.trim();
    if (trimmed) sourceLabel = trimmed;
  }

  assertPayloadSizeBudget(payload);

  return {
    name: rawName,
    category: rawCategory as ValidatedFoodPayload['category'],
    caloriesPer100g: Math.round(calories * 10) / 10,
    proteinPer100g: Math.round(protein * 10) / 10,
    carbsPer100g: Math.round(carbs * 10) / 10,
    fatsPer100g: Math.round(fats * 10) / 10,
    ...(sourceLabel ? { sourceLabel } : {}),
  };
}

export function validateGlobalFoodsBulkImport(rawItems: unknown): Array<ValidatedFoodPayload & { id?: string }> {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 200) {
    throw new DomainValidationError(
      'INVALID_BULK_FOODS_IMPORT',
      'La importación debe incluir un arreglo JSON de entre 1 y 200 alimentos.',
      400
    );
  }
  return rawItems.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new DomainValidationError(
        'INVALID_BULK_FOODS_IMPORT',
        `El elemento en índice ${idx} no es un objeto válido.`,
        400
      );
    }
    const obj = entry as Record<string, unknown>;
    const validated = validateFoodCatalogPayload(obj);
    const id = obj.id !== undefined && obj.id !== null && String(obj.id).trim() !== ''
      ? validateSafeIdentifier(obj.id, `items[${idx}].id`)
      : undefined;
    return { ...validated, ...(id ? { id } : {}) };
  });
}

const CANONICAL_EXERCISE_SUBGROUPS = new Set<string>(MUSCLE_SUBGROUP_ORDER);
const VALID_TRACKING_MODES_SET = new Set<string>(VALID_TRACKING_MODES);

export interface ValidatedExercisePayload {
  name: string;
  muscleSubgroup: MuscleSubgroup;
  equipment: string;
  trackingMode: ExerciseTrackingMode;
  defaultRestSeconds: number;
  technicalNotes: string;
}

export function validateExerciseCatalogPayload(
  payload: Record<string, unknown>
): ValidatedExercisePayload {
  const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (rawName.length < 2 || rawName.length > 160) {
    throw new DomainValidationError(
      'INVALID_EXERCISE_ITEM',
      'El nombre del ejercicio debe tener entre 2 y 160 caracteres.',
      400
    );
  }

  const rawSubgroupVal =
    payload.muscleSubgroup ?? payload.muscle_subgroup ?? payload.muscleGroup ?? '';
  const rawSubgroup = typeof rawSubgroupVal === 'string' ? rawSubgroupVal.trim() : '';
  if (!CANONICAL_EXERCISE_SUBGROUPS.has(rawSubgroup)) {
    throw new DomainValidationError(
      'INVALID_MUSCLE_SUBGROUP',
      `El subgrupo muscular '${rawSubgroup || '(vacío)'}' no es válido. Debe ser uno de los 15 subgrupos canónicos: ${MUSCLE_SUBGROUP_ORDER.join(', ')}.`,
      400
    );
  }

  const rawEquipment = payload.equipment;
  if (
    rawEquipment !== undefined &&
    rawEquipment !== null &&
    (typeof rawEquipment !== 'string' || rawEquipment.trim().length > 60)
  ) {
    throw new DomainValidationError(
      'INVALID_EXERCISE_EQUIPMENT',
      'El equipamiento no puede superar 60 caracteres.',
      400
    );
  }
  const equipment = normalizeExerciseEquipmentLabel(rawEquipment);

  const rawTrackingVal = payload.trackingMode ?? payload.tracking_mode ?? 'weight_reps';
  const rawTracking = typeof rawTrackingVal === 'string' ? rawTrackingVal.trim() : '';
  if (!VALID_TRACKING_MODES_SET.has(rawTracking)) {
    throw new DomainValidationError(
      'INVALID_TRACKING_MODE',
      "trackingMode debe ser 'weight_reps', 'bodyweight_reps' o 'distance_time'.",
      400
    );
  }

  const rawRestVal = payload.defaultRestSeconds ?? payload.default_rest_seconds;
  const coercedRest =
    rawRestVal === undefined || rawRestVal === null || String(rawRestVal).trim() === ''
      ? 90
      : coerceLocaleFiniteNumber(rawRestVal);
  if (coercedRest === undefined || coercedRest < 15 || coercedRest > 600) {
    throw new DomainValidationError(
      'INVALID_REST_SECONDS',
      'defaultRestSeconds debe estar entre 15 y 600 segundos.',
      400
    );
  }

  const rawNotesVal = payload.technicalNotes ?? payload.technical_notes ?? '';
  if (
    rawNotesVal !== undefined &&
    rawNotesVal !== null &&
    (typeof rawNotesVal !== 'string' || rawNotesVal.trim().length > 1000)
  ) {
    throw new DomainValidationError(
      'INVALID_TECHNICAL_NOTES',
      'technicalNotes no puede superar 1000 caracteres.',
      400
    );
  }
  const technicalNotes = typeof rawNotesVal === 'string' ? rawNotesVal.trim() : '';

  assertPayloadSizeBudget(payload);

  return {
    name: rawName,
    muscleSubgroup: rawSubgroup as MuscleSubgroup,
    equipment,
    trackingMode: rawTracking as ExerciseTrackingMode,
    defaultRestSeconds: Math.round(coercedRest),
    technicalNotes,
  };
}

export function validateGlobalExercisesBulkImport(
  rawItems: unknown
): Array<ValidatedExercisePayload & { id?: string }> {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 200) {
    throw new DomainValidationError(
      'INVALID_BULK_EXERCISES_IMPORT',
      'La importación debe incluir un arreglo JSON de entre 1 y 200 ejercicios.',
      400
    );
  }
  return rawItems.map((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new DomainValidationError(
        'INVALID_BULK_EXERCISES_IMPORT',
        `El elemento en índice ${idx} no es un objeto válido.`,
        400
      );
    }
    const obj = entry as Record<string, unknown>;
    const validated = validateExerciseCatalogPayload(obj);
    const id =
      obj.id !== undefined && obj.id !== null && String(obj.id).trim() !== ''
        ? validateSafeIdentifier(obj.id, `items[${idx}].id`)
        : undefined;
    return { ...validated, ...(id ? { id } : {}) };
  });
}

export function assertPayloadSizeBudget(payload: unknown): void {
  try {
    const check = assertCatalystItemSize(payload);
    if (!check.withinBudget) {
      throw new DomainValidationError(
        'PAYLOAD_BUDGET_EXCEEDED',
        `Payload (${check.bytes} bytes) exceeds safe 350 KB soft ceiling (Catalyst NoSQL hard cap is 400 KB). Split document or archive older weeks.`,
        413
      );
    }
  } catch (err) {
    if (err instanceof DomainValidationError) throw err;
    throw new DomainValidationError(
      'CATALYST_400KB_LIMIT_EXCEEDED',
      err instanceof Error ? err.message : 'Item exceeds Catalyst 400 KB limit.',
      413
    );
  }
}
