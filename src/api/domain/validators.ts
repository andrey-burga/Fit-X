/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Phase 4.2 — Browser-Safe Domain Validators
 * Strictly mirrors `src/validators/domainValidators.ts` bounds, forbidden security keys,
 * 350 KB Catalyst payload budget, and ExecutedWorkout terminal immutability.
 */

import { CATALYST_BUDGET_LIMITS } from '../contracts/cleanSlateModels';
import { CleanSlateRepositoryError } from '../contracts/repositories';
import { MUSCLE_SUBGROUP_ORDER } from '../../types/training';

function isNonEmptyString(val: unknown, maxLen = 500): val is string {
  return typeof val === 'string' && val.trim().length > 0 && val.length <= maxLen;
}

function isFiniteNumber(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
}

export function estimateUtf8Bytes(payload: unknown): number {
  const serialized = JSON.stringify(payload) ?? '';
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(serialized).length;
  }
  return Buffer.byteLength(serialized, 'utf8');
}

export function assertPayloadSizeBudget(payload: unknown): { bytes: number; withinBudget: boolean } {
  const bytes = estimateUtf8Bytes(payload);
  if (bytes > CATALYST_BUDGET_LIMITS.MAX_ITEM_BYTES) {
    throw new CleanSlateRepositoryError(
      'CATALYST_400KB_LIMIT_EXCEEDED',
      `El documento (${bytes} bytes) supera el límite físico de 400 KB de Catalyst NoSQL.`,
      413
    );
  }
  if (bytes > CATALYST_BUDGET_LIMITS.SAFE_PAYLOAD_BUDGET_BYTES) {
    throw new CleanSlateRepositoryError(
      'PAYLOAD_BUDGET_EXCEEDED',
      `El documento (${bytes} bytes) excede el presupuesto seguro de 350 KB. Divide o archiva semanas anteriores.`,
      413
    );
  }
  return { bytes, withinBudget: true };
}

export const FORBIDDEN_PROFILE_SECURITY_FIELDS = [
  'role',
  'roleVersion',
  'sessionEpoch',
  'accountStatus',
  'uid',
  'pk',
  'sk',
  'email',
  'normalizedEmail',
  'emailVerified',
  'suspendedAt',
  'suspendedBy',
] as const;

export function validateProfileSelfUpdateInput(payload: Record<string, unknown>): void {
  for (const key of FORBIDDEN_PROFILE_SECURITY_FIELDS) {
    if (key in payload) {
      throw new CleanSlateRepositoryError(
        'IMMUTABLE_SECURITY_FIELD',
        `El campo '${key}' es inmutable desde el perfil del cliente y solo puede gestionarse vía backend autorizado.`,
        403
      );
    }
  }
  if (payload.displayName !== undefined && !isNonEmptyString(payload.displayName, 120)) {
    throw new CleanSlateRepositoryError(
      'INVALID_PROFILE',
      'El nombre visible es obligatorio (máx. 120 caracteres).',
      400
    );
  }
  if (payload.onboardingStep !== undefined && !isFiniteNumber(payload.onboardingStep, 1, 6)) {
    throw new CleanSlateRepositoryError(
      'INVALID_PROFILE',
      'El paso de onboarding debe estar entre 1 y 6.',
      400
    );
  }
}

export function validateBiometricsInput(payload: Record<string, unknown>): void {
  if (!isFiniteNumber(payload.weightKg, 20, 350)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'El peso corporal debe estar entre 20 y 350 kg.', 400);
  }
  if (!isFiniteNumber(payload.heightCm, 90, 260)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'La estatura debe estar entre 90 y 260 cm.', 400);
  }
  if (!isFiniteNumber(payload.age, 12, 120)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'La edad debe estar entre 12 y 120 años.', 400);
  }
  if (!isFiniteNumber(payload.bodyFatPct, 2, 70)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'El % de grasa corporal debe estar entre 2% y 70%.', 400);
  }
  if (!isFiniteNumber(payload.palFactor, 1.0, 2.5)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'El factor PAL debe estar entre 1.0 y 2.5.', 400);
  }
  if (payload.targetDeltaKcal !== undefined && !isFiniteNumber(payload.targetDeltaKcal, -2000, 2000)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'El delta calórico debe estar entre -2000 y +2000 kcal.', 400);
  }
  if (payload.proteinPerKg !== undefined && !isFiniteNumber(payload.proteinPerKg, 0.5, 4.5)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'La proteína por kg debe estar entre 0.5 y 4.5 g/kg.', 400);
  }
  if (payload.fatPerKg !== undefined && !isFiniteNumber(payload.fatPerKg, 0.3, 3.0)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'La grasa por kg debe estar entre 0.3 y 3.0 g/kg.', 400);
  }
  if (payload.dayTypeMacroAdjustments !== undefined) {
    if (
      typeof payload.dayTypeMacroAdjustments !== 'object' ||
      payload.dayTypeMacroAdjustments === null ||
      Array.isArray(payload.dayTypeMacroAdjustments)
    ) {
      throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', 'dayTypeMacroAdjustments debe ser un objeto.', 400);
    }
    const adj = payload.dayTypeMacroAdjustments as Record<string, unknown>;
    for (const key of ['strength', 'longRun'] as const) {
      const entry = adj[key];
      if (entry !== undefined) {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          throw new CleanSlateRepositoryError('INVALID_BIOMETRICS', `Ajuste ${key} inválido.`, 400);
        }
        const e = entry as Record<string, unknown>;
        if (!isFiniteNumber(e.carbsDeltaG, -300, 400) || !isFiniteNumber(e.fatsDeltaG, -100, 150)) {
          throw new CleanSlateRepositoryError(
            'INVALID_BIOMETRICS',
            'Los deltas por tipo de día deben estar en [-300, 400]g carbos y [-100, 150]g grasas.',
            400
          );
        }
      }
    }
  }
}

export function validateBiometricLogInput(payload: Record<string, unknown>): void {
  if (
    payload.date !== undefined &&
    (!isNonEmptyString(payload.date, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.date)))
  ) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRIC_LOG', 'La fecha debe cumplir el formato YYYY-MM-DD.', 400);
  }
  if (!isFiniteNumber(payload.weightKg, 20, 350)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRIC_LOG', 'El peso corporal debe estar entre 20 y 350 kg.', 400);
  }
  if (payload.bodyFatPct !== undefined && !isFiniteNumber(payload.bodyFatPct, 2, 70)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRIC_LOG', 'El % de grasa corporal debe estar entre 2% y 70%.', 400);
  }
  if (payload.heightCm !== undefined && !isFiniteNumber(payload.heightCm, 90, 260)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRIC_LOG', 'La estatura debe estar entre 90 y 260 cm.', 400);
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 500)) {
    throw new CleanSlateRepositoryError('INVALID_BIOMETRIC_LOG', 'La nota no puede superar 500 caracteres.', 400);
  }
  assertPayloadSizeBudget(payload);
}

export function validateMealLogInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.dateTime, 40) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(payload.dateTime))) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'La fecha y hora deben cumplir el formato YYYY-MM-DDTHH:mm.', 400);
  }
  if (!isNonEmptyString(payload.name, 200)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'El nombre de la comida es obligatorio.', 400);
  }
  if (!isFiniteNumber(payload.kcal, 0, 10000)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'Las calorías deben estar entre 0 y 10,000 kcal.', 400);
  }
  if (!isFiniteNumber(payload.protein, 0, 1000) || !isFiniteNumber(payload.carbs, 0, 1500) || !isFiniteNumber(payload.fat, 0, 1000)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'Los macronutrientes están fuera de los límites permitidos.', 400);
  }
  if (payload.grams !== undefined && !isFiniteNumber(payload.grams, 0, 10000)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'Los gramos deben estar entre 0 y 10,000 g.', 400);
  }
  if (payload.fiber !== undefined && !isFiniteNumber(payload.fiber, 0, 500)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'La fibra debe estar entre 0 y 500 g.', 400);
  }
  if (payload.portion !== undefined && (typeof payload.portion !== 'string' || payload.portion.length > 200)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'La porción no puede superar 200 caracteres.', 400);
  }
  if (payload.description !== undefined && (typeof payload.description !== 'string' || payload.description.length > 1000)) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_LOG', 'La descripción no puede superar 1000 caracteres.', 400);
  }
}

export function validateDailyLogInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.date, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.date))) {
    throw new CleanSlateRepositoryError('INVALID_DAILY_LOG', 'La fecha debe cumplir el formato YYYY-MM-DD.', 400);
  }
  if (!isFiniteNumber(payload.waterLiters, 0, 20)) {
    throw new CleanSlateRepositoryError('INVALID_DAILY_LOG', 'La hidratación debe estar entre 0 y 20 litros.', 400);
  }
  if (payload.fastingDeclared !== undefined && typeof payload.fastingDeclared !== 'boolean') {
    throw new CleanSlateRepositoryError('INVALID_DAILY_LOG', 'fastingDeclared debe ser booleano.', 400);
  }
  if (
    payload.dayType !== undefined &&
    payload.dayType !== 'base' &&
    payload.dayType !== 'strength' &&
    payload.dayType !== 'long_run'
  ) {
    throw new CleanSlateRepositoryError(
      'INVALID_DAILY_LOG',
      'dayType debe ser base, strength o long_run.',
      400
    );
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 1000)) {
    throw new CleanSlateRepositoryError('INVALID_DAILY_LOG', 'La nota diaria no puede superar 1000 caracteres.', 400);
  }
  assertPayloadSizeBudget(payload);
}

export function validateGroceryInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new CleanSlateRepositoryError('INVALID_GROCERY', 'El nombre del artículo es obligatorio.', 400);
  }
  if (payload.quantity !== undefined && !isFiniteNumber(payload.quantity, 0, 100000)) {
    throw new CleanSlateRepositoryError('INVALID_GROCERY', 'La cantidad debe ser un número finito >= 0.', 400);
  }
  if (payload.status !== undefined && !['pending', 'bought', 'in_pantry', 'completed'].includes(String(payload.status))) {
    throw new CleanSlateRepositoryError('INVALID_GROCERY', 'Estado de compra inválido.', 400);
  }
}

export function validateRecipeInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new CleanSlateRepositoryError('INVALID_RECIPE', 'El nombre de la receta es obligatorio.', 400);
  }
  if (!Array.isArray(payload.ingredients) || payload.ingredients.length === 0) {
    throw new CleanSlateRepositoryError('INVALID_RECIPE', 'La receta debe incluir al menos un ingrediente.', 400);
  }
  assertPayloadSizeBudget(payload);
}

export function validateMealPlanInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.weekStart, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.weekStart))) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_PLAN', 'weekStart debe cumplir YYYY-MM-DD.', 400);
  }
  if (typeof payload.days !== 'object' || payload.days === null) {
    throw new CleanSlateRepositoryError('INVALID_MEAL_PLAN', 'El mapa de días del plan es obligatorio.', 400);
  }
  assertPayloadSizeBudget(payload);
}

const VALID_MESOCYCLE_GOALS = new Set(['hypertrophy', 'strength', 'cut_maintenance', 'recomp']);
const VALID_MESOCYCLE_STATUSES = new Set(['active', 'completed', 'paused']);
const VALID_MESOCYCLE_DURATIONS = new Set([4, 5, 6, 8]);

export function validateMesocycleInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 120)) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'El nombre del mesociclo es obligatorio (máx. 120 caracteres).', 400);
  }
  if (!VALID_MESOCYCLE_GOALS.has(String(payload.goal))) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'El objetivo del mesociclo no es válido.', 400);
  }
  if (!isNonEmptyString(payload.startDate, 20) || !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.startDate))) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'La fecha de inicio debe cumplir YYYY-MM-DD.', 400);
  }
  const duration = Number(payload.durationWeeks);
  if (!Number.isInteger(duration) || !VALID_MESOCYCLE_DURATIONS.has(duration)) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'La duración debe ser 4, 5, 6 u 8 semanas.', 400);
  }
  if (!VALID_MESOCYCLE_STATUSES.has(String(payload.status))) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'El estado del mesociclo no es válido.', 400);
  }
  if (payload.routineId !== undefined && payload.routineId !== null && payload.routineId !== '') {
    if (!isNonEmptyString(payload.routineId, 128) || !/^[A-Za-z0-9_-]+$/.test(payload.routineId)) {
      throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'El identificador de la rutina asociada no es válido.', 400);
    }
  }
  if (payload.isDeloadWeek !== undefined && typeof payload.isDeloadWeek !== 'boolean') {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'El indicador de descarga debe ser booleano.', 400);
  }
  if (payload.notes !== undefined && (typeof payload.notes !== 'string' || payload.notes.length > 1000)) {
    throw new CleanSlateRepositoryError('INVALID_MESOCYCLE', 'Las notas no pueden superar 1,000 caracteres.', 400);
  }
  assertPayloadSizeBudget(payload);
}

const VALID_ROUTINE_GOALS = new Set(['hipertrofia', 'fuerza', 'recomposicion', 'resistencia']);

export function validateWorkoutRoutineInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 200)) {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'El nombre de la rutina es obligatorio.', 400);
  }
  if (payload.description !== undefined && (typeof payload.description !== 'string' || payload.description.length > 2000)) {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'La descripción no puede superar 2000 caracteres.', 400);
  }
  if (payload.goal !== undefined && !VALID_ROUTINE_GOALS.has(String(payload.goal))) {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'El objetivo de la rutina es inválido.', 400);
  }
  if (payload.frequencyDays !== undefined && !isFiniteNumber(payload.frequencyDays, 1, 14)) {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'La frecuencia semanal debe estar entre 1 y 14 días.', 400);
  }
  if (payload.isActive !== undefined && typeof payload.isActive !== 'boolean') {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'isActive debe ser booleano.', 400);
  }
  if (payload.isDefault !== undefined && typeof payload.isDefault !== 'boolean') {
    throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'isDefault debe ser booleano.', 400);
  }
  if (payload.days !== undefined) {
    if (!Array.isArray(payload.days) || payload.days.length > 14) {
      throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Los días de la rutina no pueden superar 14.', 400);
    }
    for (const rawDay of payload.days) {
      if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
        throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Cada día de la rutina debe ser un objeto.', 400);
      }
      const day = rawDay as Record<string, unknown>;
      if (!isNonEmptyString(day.id, 120) || !isNonEmptyString(day.name, 200)) {
        throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Cada día requiere id y nombre.', 400);
      }
      if (!Array.isArray(day.exercises) || day.exercises.length > 40) {
        throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Cada día admite hasta 40 ejercicios.', 400);
      }
      for (const rawEx of day.exercises) {
        if (!rawEx || typeof rawEx !== 'object' || Array.isArray(rawEx)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Cada ejercicio planificado debe ser un objeto.', 400);
        }
        const ex = rawEx as Record<string, unknown>;
        if (!isNonEmptyString(ex.exerciseId, 128)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Cada ejercicio requiere exerciseId.', 400);
        }
        if (!isFiniteNumber(ex.sets, 1, 30)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'Las series objetivo deben estar entre 1 y 30.', 400);
        }
        if (!isFiniteNumber(ex.repsMin, 1, 200) || !isFiniteNumber(ex.repsMax, 1, 200)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'El rango de repeticiones debe estar entre 1 y 200.', 400);
        }
        if (Number(ex.repsMax) < Number(ex.repsMin)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'repsMax debe ser mayor o igual que repsMin.', 400);
        }
        if (!isFiniteNumber(ex.restSeconds, 0, 900)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'El descanso debe estar entre 0 y 900 segundos.', 400);
        }
        if (ex.targetRir !== undefined && !isFiniteNumber(ex.targetRir, 0, 10)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'El RIR objetivo debe estar entre 0 y 10.', 400);
        }
        if (ex.targetWeightKg !== undefined && !isFiniteNumber(ex.targetWeightKg, 0, 1000)) {
          throw new CleanSlateRepositoryError('INVALID_ROUTINE', 'La carga objetivo debe estar entre 0 y 1000 kg.', 400);
        }
      }
    }
  }
  assertPayloadSizeBudget(payload);
}

export function assertExecutedWorkoutMutable(status: string): void {
  if (status !== 'in_progress') {
    throw new CleanSlateRepositoryError(
      'WORKOUT_TERMINAL_IMMUTABLE',
      `La sesión en estado terminal '${status}' es inmutable y no acepta modificaciones ni nuevas series.`,
      409
    );
  }
}

export function validateWorkoutSetInput(
  payload: Record<string, unknown>,
  parentStatus: string | null
): void {
  if (!isNonEmptyString(payload.executedWorkoutId, 120)) {
    throw new CleanSlateRepositoryError('MISSING_PARENT_WORKOUT', 'executedWorkoutId es obligatorio.', 400);
  }
  if (parentStatus === null) {
    throw new CleanSlateRepositoryError(
      'PARENT_WORKOUT_NOT_FOUND',
      `La sesión padre '${String(payload.executedWorkoutId)}' no existe en la partición del atleta.`,
      409
    );
  }
  if (parentStatus !== 'in_progress') {
    throw new CleanSlateRepositoryError(
      'PARENT_WORKOUT_NOT_ACTIVE',
      `No se pueden registrar series cuando la sesión padre tiene estado '${parentStatus}'.`,
      409
    );
  }
  if (!isNonEmptyString(payload.exerciseId, 120) || !isNonEmptyString(payload.exerciseName, 200)) {
    throw new CleanSlateRepositoryError('INVALID_WORKOUT_SET', 'El ejercicio es obligatorio.', 400);
  }
  if (!isFiniteNumber(payload.weightKg, 0, 1000)) {
    throw new CleanSlateRepositoryError('INVALID_WORKOUT_SET', 'El peso debe estar entre 0 y 1,000 kg.', 400);
  }
  if (!isFiniteNumber(payload.reps, 0, 1000)) {
    throw new CleanSlateRepositoryError('INVALID_WORKOUT_SET', 'Las repeticiones deben estar entre 0 y 1,000.', 400);
  }
  if (!isFiniteNumber(payload.rir, 0, 10)) {
    throw new CleanSlateRepositoryError('INVALID_WORKOUT_SET', 'El RIR debe estar entre 0 y 10.', 400);
  }
}

export function validateCardioInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.date, 25)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'La fecha de la sesión es obligatoria.', 400);
  }
  if (!isNonEmptyString(payload.title, 200)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'El título de la sesión es obligatorio.', 400);
  }
  if (!isFiniteNumber(payload.durationMinutes, 0.1, 600)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'La duración debe estar entre 0.1 y 600 minutos.', 400);
  }
  if (payload.durationSeconds !== undefined && !isFiniteNumber(payload.durationSeconds, 10, 36000)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'La duración en segundos debe estar entre 10 y 36,000.', 400);
  }
  if (payload.distanceKm !== undefined && !isFiniteNumber(payload.distanceKm, 0, 300)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'La distancia debe estar entre 0 y 300 km.', 400);
  }
  if (payload.rpe !== undefined && !isFiniteNumber(payload.rpe, 1, 10)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'El RPE debe estar entre 1 y 10.', 400);
  }
  if (payload.rounds !== undefined && !isFiniteNumber(payload.rounds, 1, 200)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'Las rondas deben estar entre 1 y 200.', 400);
  }
  if (payload.avgHeartRate !== undefined && !isFiniteNumber(payload.avgHeartRate, 35, 240)) {
    throw new CleanSlateRepositoryError('INVALID_CARDIO', 'La FC promedio debe estar entre 35 y 240 bpm.', 400);
  }
}

export function validateNotificationInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.title, 200) || !isNonEmptyString(payload.message, 1000)) {
    throw new CleanSlateRepositoryError('INVALID_NOTIFICATION', 'Título y mensaje son obligatorios.', 400);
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

export function validateHybridFoodInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 160) || String(payload.name).trim().length < 2) {
    throw new CleanSlateRepositoryError(
      'INVALID_FOOD_ITEM',
      'El nombre del alimento debe tener entre 2 y 160 caracteres.',
      400
    );
  }
  const cat = typeof payload.category === 'string' ? payload.category.trim() : '';
  if (!VALID_HYBRID_FOOD_CATEGORIES.has(cat)) {
    throw new CleanSlateRepositoryError(
      'INVALID_FOOD_CATEGORY',
      'Selecciona una categoría nutricional válida.',
      400
    );
  }
  if (!isFiniteNumber(payload.caloriesPer100g, 0, 1200)) {
    throw new CleanSlateRepositoryError(
      'INVALID_FOOD_MACROS',
      'Las calorías por 100g deben estar entre 0 y 1,200 kcal.',
      400
    );
  }
  if (
    !isFiniteNumber(payload.proteinPer100g, 0, 100) ||
    !isFiniteNumber(payload.carbsPer100g, 0, 100) ||
    !isFiniteNumber(payload.fatsPer100g, 0, 100)
  ) {
    throw new CleanSlateRepositoryError(
      'INVALID_FOOD_MACROS',
      'Proteína, carbohidratos y grasas por 100g deben estar entre 0 y 100 g.',
      400
    );
  }
}

const VALID_SUBGROUPS_SET = new Set<string>(MUSCLE_SUBGROUP_ORDER);
const VALID_TRACKING_MODES_SET = new Set<string>(['weight_reps', 'bodyweight_reps', 'distance_time']);

export function validateHybridExerciseInput(payload: Record<string, unknown>): void {
  if (!isNonEmptyString(payload.name, 160) || String(payload.name).trim().length < 2) {
    throw new CleanSlateRepositoryError(
      'INVALID_EXERCISE_NAME',
      'El nombre del ejercicio debe tener entre 2 y 160 caracteres.',
      400
    );
  }
  const subgroup = typeof payload.muscleSubgroup === 'string' ? payload.muscleSubgroup.trim() : '';
  if (!VALID_SUBGROUPS_SET.has(subgroup)) {
    throw new CleanSlateRepositoryError(
      'INVALID_MUSCLE_SUBGROUP',
      'Selecciona uno de los 15 subgrupos musculares oficiales.',
      400
    );
  }
  if (payload.trackingMode !== undefined && !VALID_TRACKING_MODES_SET.has(String(payload.trackingMode))) {
    throw new CleanSlateRepositoryError(
      'INVALID_TRACKING_MODE',
      'Selecciona una modalidad de seguimiento válida.',
      400
    );
  }
  if (
    payload.defaultRestSeconds !== undefined &&
    !isFiniteNumber(payload.defaultRestSeconds, 15, 600)
  ) {
    throw new CleanSlateRepositoryError(
      'INVALID_REST_SECONDS',
      'El descanso sugerido debe estar entre 15 y 600 segundos.',
      400
    );
  }
  if (
    payload.technicalNotes !== undefined &&
    typeof payload.technicalNotes === 'string' &&
    payload.technicalNotes.length > 1000
  ) {
    throw new CleanSlateRepositoryError(
      'INVALID_TECHNICAL_NOTES',
      'Las notas técnicas no pueden exceder 1,000 caracteres.',
      400
    );
  }
}
