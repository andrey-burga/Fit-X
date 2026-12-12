/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Server-Only Gemini AI Service
 *
 * Security Guarantees:
 * - Reads `process.env.GEMINI_API_KEY` exclusively on the Node.js server.
 * - Uses strict JSON Schema structured outputs (`responseMimeType: "application/json"`).
 * - Enforces per-user sliding-window rate limits (25 requests/hour per authenticated `uid`).
 * - Redacts secrets from upstream error messages before returning safe JSON responses.
 */

import { GoogleGenAI, Type, type GenerateContentParameters, type Schema } from '@google/genai';
import {
  formatRoutineCoachCompactPrompt,
  formatWeeklyCoachCompactPrompt,
  get14DayAthleteTelemetryFromPg,
  get28DayRoutineCoachContextFromPg,
  summarize14DayTelemetryFromEntities,
  summarize28DayRoutineCoachContextFromEntities,
  type Athlete14DayTelemetry,
  type Athlete28DayRoutineCoachContext,
  type TelemetryRawEntity,
} from '../db/athleteAiTelemetryQueries.js';
import {
  computeAthleteDataFingerprintFromEntities,
  computeAthleteDataFingerprintFromPg,
  getCachedAiAnalysis,
  upsertCachedAiAnalysis,
  type AiAnalysisCacheType,
} from '../db/aiAnalysisCacheQueries.js';
import { redactSecretsFromString } from '../sdk/catalystSdkBridge.js';
import type { AthleteDataService } from './athleteDataService.js';
import type { AuthoritativeActor } from '../types/cleanSlate.js';
import {
  VALID_HYBRID_FOOD_CATEGORIES,
  type HybridFoodCategory,
} from '../db/foodCatalogQueries.js';
import {
  MUSCLE_SUBGROUP_ORDER,
  normalizeMuscleSubgroup,
  type MuscleSubgroup,
} from '../domain/muscleSubgroups.js';
import { listGlobalExercises, type GlobalExerciseRecord } from '../db/exerciseCatalogQueries.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_MODEL_FALLBACKS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash-lite',
] as const;
export const AI_RATE_LIMIT_MAX_REQUESTS = 25;
export const AI_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MISSING_KEY_MESSAGE = 'Configura GEMINI_API_KEY en Render para activar el asistente IA';

export function resolveGeminiModelCandidates(): string[] {
  const envModel = (process.env.GEMINI_MODEL || '').trim();
  const primary = envModel || DEFAULT_GEMINI_MODEL;
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const model of [primary, ...GEMINI_MODEL_FALLBACKS]) {
    if (model && !seen.has(model)) {
      seen.add(model);
      candidates.push(model);
    }
  }
  return candidates;
}

function isGeminiModelNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && /\b404\b|NOT_FOUND|no longer available/i.test(err);
  }
  const obj = err as Record<string, any>;
  if (
    obj.status === 404 ||
    obj.statusCode === 404 ||
    obj.code === 404 ||
    obj.error?.code === 404 ||
    obj.error?.status === 'NOT_FOUND'
  ) {
    return true;
  }
  const msg = typeof obj.message === 'string' ? obj.message : '';
  return /\b404\b|NOT_FOUND|is no longer available|not found for API version|not supported for generateContent/i.test(
    msg
  );
}

async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>,
  contextLabel: string
): Promise<{ text: string; modelUsed: string }> {
  const candidates = resolveGeminiModelCandidates();
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const response = await ai.models.generateContent({
        model,
        ...params,
      });
      return { text: response.text ?? '', modelUsed: model };
    } catch (err) {
      lastError = err;
      const hasNext = i < candidates.length - 1;
      if (hasNext && isGeminiModelNotFoundError(err)) {
        console.warn(
          JSON.stringify({
            event: 'VIGORCORE_GEMINI_MODEL_FALLBACK',
            failedModel: model,
            nextModel: candidates[i + 1],
          })
        );
        continue;
      }
      break;
    }
  }

  const safeMsg = redactSecretsFromString(
    lastError instanceof Error ? lastError.message : 'Error al consultar Gemini.'
  );
  throw new GeminiAiError(
    502,
    'GEMINI_UPSTREAM_ERROR',
    `${contextLabel}: ${safeMsg.slice(0, 180)}`
  );
}

export type ValidMealMoment = 'desayuno' | 'almuerzo' | 'merienda' | 'cena' | 'snack';

const VALID_MEAL_MOMENTS = new Set<ValidMealMoment>([
  'desayuno',
  'almuerzo',
  'merienda',
  'cena',
  'snack',
]);

export class GeminiAiError extends Error {
  constructor(
    public readonly statusCode: 400 | 429 | 502 | 503,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'GeminiAiError';
  }
}

export interface ParsedMealFoodItem {
  name: string;
  grams: number;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatsG: number;
  confidenceNote: string;
}

export interface ParsedMealResponse {
  items: ParsedMealFoodItem[];
  summary: string;
}

export interface WeeklyCoachAnalysisResponse {
  headline: string;
  strengths: string[];
  adjustments: string[];
  nextWeekFocus: string[];
  generatedAt: string;
  windowStartDate: string;
  windowEndDate: string;
  metricsSnapshot: Athlete14DayTelemetry;
  cached?: boolean;
  hasCached?: boolean;
}

export interface WeeklyCoachOptions {
  forceRefresh?: boolean;
  cacheOnly?: boolean;
  windowDays?: 14 | 28;
}

export type WeeklyCoachServiceResult =
  | (WeeklyCoachAnalysisResponse & { cached: boolean; hasCached: true })
  | { hasCached: false; cached: false };

class PerUserHourlyRateLimiter {
  private readonly hitsByUid = new Map<string, number[]>();

  consume(uid: string, nowMs = Date.now()): void {
    const cleanUid = uid.trim();
    if (!cleanUid) {
      throw new GeminiAiError(400, 'INVALID_ACTOR_UID', 'Usuario inválido para límite de IA.');
    }

    const cutoff = nowMs - AI_RATE_LIMIT_WINDOW_MS;
    const recent = (this.hitsByUid.get(cleanUid) ?? []).filter(ts => ts > cutoff);

    if (recent.length >= AI_RATE_LIMIT_MAX_REQUESTS) {
      this.hitsByUid.set(cleanUid, recent);
      const oldestTs = recent[0] ?? nowMs;
      const retryMinutes = Math.max(1, Math.ceil((oldestTs + AI_RATE_LIMIT_WINDOW_MS - nowMs) / 60000));
      throw new GeminiAiError(
        429,
        'AI_RATE_LIMIT_EXCEEDED',
        `Alcanzaste el límite de ${AI_RATE_LIMIT_MAX_REQUESTS} consultas IA por hora. Podrás volver a consultar en ~${retryMinutes} min.`
      );
    }

    recent.push(nowMs);
    this.hitsByUid.set(cleanUid, recent);

    // Opportunistic sweep to keep map bounded
    if (this.hitsByUid.size > 2000) {
      for (const [k, timestamps] of this.hitsByUid.entries()) {
        if (timestamps.every(ts => ts <= cutoff)) {
          this.hitsByUid.delete(k);
        }
      }
    }
  }
}

const aiRateLimiter = new PerUserHourlyRateLimiter();

function getConfiguredGeminiClient(): GoogleGenAI {
  const rawKey = (process.env.GEMINI_API_KEY || '').trim();
  if (
    !rawKey ||
    rawKey === 'MY_GEMINI_API_KEY' ||
    rawKey === 'replace-with-gemini-api-key'
  ) {
    throw new GeminiAiError(503, 'GEMINI_NOT_CONFIGURED', MISSING_KEY_MESSAGE);
  }

  return new GoogleGenAI({
    apiKey: rawKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function clampRound(val: unknown, min: number, max: number, decimals = 1): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : Number(val);
  if (!Number.isFinite(num)) return min;
  const clamped = Math.min(max, Math.max(min, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

const PARSE_MEAL_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      description: 'Lista desglosada de alimentos o preparaciones individuales detectadas en la comida.',
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Nombre claro en español del alimento o preparación (ej. Pechuga de pollo a la plancha).',
          },
          grams: {
            type: Type.NUMBER,
            description: 'Peso neto estimado en gramos (g) o mililitros equivalentes.',
          },
          calories: {
            type: Type.NUMBER,
            description: 'Calorías totales estimadas (kcal) para la porción.',
          },
          proteinG: {
            type: Type.NUMBER,
            description: 'Gramos de proteína estimados.',
          },
          carbsG: {
            type: Type.NUMBER,
            description: 'Gramos de carbohidratos totales estimados.',
          },
          fatsG: {
            type: Type.NUMBER,
            description: 'Gramos de grasa estimados.',
          },
          confidenceNote: {
            type: Type.STRING,
            description: 'Nota breve explicando la porción o supuesto aplicado (ej. "Porción estándar casera 150 g cocidos").',
          },
        },
        required: ['name', 'grams', 'calories', 'proteinG', 'carbsG', 'fatsG', 'confidenceNote'],
      },
    },
    summary: {
      type: Type.STRING,
      description: 'Resumen nutricional breve en español de la comida completa (1 frase).',
    },
  },
  required: ['items', 'summary'],
};

const WEEKLY_COACH_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    headline: {
      type: Type.STRING,
      description: 'Titular ejecutivo en español (máximo 18 palabras) resumiendo el estado de los últimos 14 días.',
    },
    strengths: {
      type: Type.ARRAY,
      description: 'De 2 a 4 fortalezas concretas basadas en las métricas reales del atleta.',
      items: { type: Type.STRING },
    },
    adjustments: {
      type: Type.ARRAY,
      description: 'De 2 a 4 ajustes accionables y específicos de entrenamiento, running o nutrición.',
      items: { type: Type.STRING },
    },
    nextWeekFocus: {
      type: Type.ARRAY,
      description: 'De 2 a 3 focos prioritarios medibles para los próximos 7 días.',
      items: { type: Type.STRING },
    },
  },
  required: ['headline', 'strengths', 'adjustments', 'nextWeekFocus'],
};

export function assertAiRateLimit(uid: string): void {
  aiRateLimiter.consume(uid);
}

export async function parseMealWithGemini(
  uid: string,
  input: { description: unknown; mealMoment?: unknown }
): Promise<ParsedMealResponse> {
  if (typeof input.description !== 'string') {
    throw new GeminiAiError(400, 'INVALID_MEAL_DESCRIPTION', 'La descripción de la comida debe ser texto.');
  }

  const description = input.description.trim();
  if (description.length < 3 || description.length > 1000) {
    throw new GeminiAiError(
      400,
      'INVALID_MEAL_DESCRIPTION',
      'Describe tu comida en entre 3 y 1000 caracteres.'
    );
  }

  let mealMoment: ValidMealMoment | undefined;
  if (input.mealMoment !== undefined && input.mealMoment !== null && String(input.mealMoment).trim() !== '') {
    const normalizedMoment = String(input.mealMoment).trim().toLowerCase() as ValidMealMoment;
    if (!VALID_MEAL_MOMENTS.has(normalizedMoment)) {
      throw new GeminiAiError(
        400,
        'INVALID_MEAL_MOMENT',
        'El momento de comida debe ser desayuno, almuerzo, merienda, cena o snack.'
      );
    }
    mealMoment = normalizedMoment;
  }

  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(uid);

  const systemInstruction = [
    'Eres un nutricionista deportivo experto en gastronomía latinoamericana y colombiana (referencias USDA SR Legacy / ICBF).',
    'Tu tarea es descomponer la descripción libre de una comida en alimentos individuales con pesos realistas en gramos y macronutrientes precisos.',
    'Reglas estrictas:',
    '- Usa porciones típicas colombianas/latinas cuando no se especifiquen gramos exactos (ej. arepa mediana ~110 g, 1 huevo ~55 g, pocillo/taza de arroz cocido ~150 g, filete de pechuga estándar ~150 g, tajada madura ~60 g, aguacate 1/4 ~50 g, café con leche ~200 ml).',
    '- Asegúrate de que calories ≈ proteinG*4 + carbsG*4 + fatsG*9 con coherencia fisiológica.',
    '- No inventes ingredientes que el usuario no mencionó, excepto el aceite mínimo razonable de cocción si menciona "frito" o "huevos revueltos".',
    '- Responde exclusivamente en español siguiendo el esquema JSON solicitado.',
  ].join('\n');

  const userPrompt = [
    mealMoment ? `Momento del día: ${mealMoment}` : 'Momento del día: no especificado',
    `Descripción del atleta: "${description}"`,
  ].join('\n');

  const { text: rawText } = await generateContentWithModelFallback(
    ai,
    {
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: PARSE_MEAL_SCHEMA,
        temperature: 0.2,
      },
    },
    'No se pudo analizar la comida con Gemini'
  );

  if (!rawText || !rawText.trim()) {
    throw new GeminiAiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini devolvió una respuesta vacía.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiAiError(502, 'GEMINI_INVALID_JSON', 'La respuesta de Gemini no es JSON válido.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: ParsedMealFoodItem[] = rawItems
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map(item => {
      const name = typeof item.name === 'string' ? item.name.trim().slice(0, 160) : '';
      const grams = clampRound(item.grams, 1, 5000, 0);
      const proteinG = clampRound(item.proteinG, 0, 500, 1);
      const carbsG = clampRound(item.carbsG, 0, 1000, 1);
      const fatsG = clampRound(item.fatsG, 0, 500, 1);
      const rawCalories = clampRound(item.calories, 0, 8000, 0);
      const fallbackCalories = Math.round(proteinG * 4 + carbsG * 4 + fatsG * 9);
      const calories = rawCalories > 0 ? rawCalories : fallbackCalories;
      const confidenceNote =
        typeof item.confidenceNote === 'string' && item.confidenceNote.trim()
          ? item.confidenceNote.trim().slice(0, 220)
          : `Porción estimada de ${grams} g`;

      return {
        name,
        grams,
        calories,
        proteinG,
        carbsG,
        fatsG,
        confidenceNote,
      };
    })
    .filter(item => item.name.length > 0)
    .slice(0, 20);

  if (items.length === 0) {
    throw new GeminiAiError(
      400,
      'MEAL_NOT_RECOGNIZED',
      'No se identificaron alimentos válidos en tu descripción. Intenta ser un poco más específico.'
    );
  }

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 320)
      : `Se estimaron ${items.length} alimentos (${Math.round(items.reduce((s, i) => s + i.calories, 0))} kcal totales).`;

  return { items, summary };
}

function mapSnapshotToWeeklyTelemetryEntities(
  snapshot: Awaited<ReturnType<AthleteDataService['hydrateAthleteWorkspace']>>
): TelemetryRawEntity[] {
  const entities: TelemetryRawEntity[] = [];

  if (snapshot.biometrics) {
    entities.push({
      entityType: 'BIOMETRICS',
      entityDate: '',
      createdAt: snapshot.profile.updatedAt,
      updatedAt: snapshot.profile.updatedAt,
      payload: snapshot.biometrics,
    });
  }
  const pushItems = (
    items: ReadonlyArray<{
      entityType: string;
      entityDateKey?: string;
      createdAt: string;
      updatedAt?: string;
      payload: Record<string, unknown>;
    }>
  ) => {
    for (const item of items) {
      entities.push({
        entityType: item.entityType,
        entityDate: item.entityDateKey || '',
        createdAt: item.createdAt,
        updatedAt: item.updatedAt || item.createdAt,
        payload: item.payload,
      });
    }
  };

  pushItems(snapshot.workoutRoutines);
  pushItems(snapshot.executedWorkouts);
  pushItems(snapshot.workoutSets);
  pushItems(snapshot.cardioSessions);
  pushItems(snapshot.mealLogs);
  pushItems(snapshot.dailyLogs);
  pushItems(snapshot.biometricLogs);

  return entities;
}

export async function generateWeeklyCoachWithGemini(
  actor: AuthoritativeActor,
  athleteService: AthleteDataService,
  options: WeeklyCoachOptions = {}
): Promise<WeeklyCoachServiceResult> {
  const windowDays: 14 | 28 = options.windowDays === 28 ? 28 : 14;
  const cacheType: AiAnalysisCacheType = windowDays === 28 ? 'weekly_coach_28d' : 'weekly_coach_14d';
  const forceRefresh = options.forceRefresh === true;
  const cacheOnly = options.cacheOnly === true;

  let fingerprint = await computeAthleteDataFingerprintFromPg(actor.catalystUserId, cacheType);
  let fallbackEntities: TelemetryRawEntity[] | null = null;

  if (!fingerprint) {
    const snapshot = await athleteService.hydrateAthleteWorkspace(actor, { maxPages: 50 });
    fallbackEntities = mapSnapshotToWeeklyTelemetryEntities(snapshot);
    fingerprint = computeAthleteDataFingerprintFromEntities(cacheType, fallbackEntities);
  }

  if (!forceRefresh) {
    const cached = await getCachedAiAnalysis<WeeklyCoachAnalysisResponse>(
      actor.catalystUserId,
      cacheType,
      fingerprint
    );
    if (cached && cached.payload && cached.payload.headline) {
      return {
        ...cached.payload,
        cached: true,
        hasCached: true,
      };
    }
  }

  if (cacheOnly) {
    return {
      hasCached: false,
      cached: false,
    };
  }

  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(actor.catalystUserId);

  const telemetry = fallbackEntities
    ? summarize14DayTelemetryFromEntities(fallbackEntities, Date.now(), windowDays)
    : ((await get14DayAthleteTelemetryFromPg(actor.catalystUserId, Date.now(), windowDays)) ??
      summarize14DayTelemetryFromEntities([], Date.now(), windowDays));

  const systemInstruction = [
    `Head Coach de Fuerza, Running y Nutrición VigorCore (${windowDays}d).`,
    'Analiza 100% del resumen compacto en español, directo y accionable:',
    '- Cita cifras reales (kg, series/sem en los 15 subgrupos de SUBGRUPOS_15, ejercicios en sobrecarga vs estancados, km, ritmo, fondo máx, kcal/macros con tipos de día, agua y tendencia de peso) sin inventar datos.',
    '- Evalúa desequilibrios entre subgrupos musculares (ej. cuádriceps vs isquios/glúteos, dorsal vs espalda alta, deltoides ant/lat/post).',
    '- Señala pilares sin datos de forma constructiva.',
  ].join('\n');

  const userPrompt = formatWeeklyCoachCompactPrompt(telemetry);

  const { text: rawText } = await generateContentWithModelFallback(
    ai,
    {
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: WEEKLY_COACH_SCHEMA,
        temperature: 0.3,
      },
    },
    'No se pudo generar el análisis semanal con Gemini'
  );

  if (!rawText || !rawText.trim()) {
    throw new GeminiAiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini devolvió una respuesta vacía.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiAiError(502, 'GEMINI_INVALID_JSON', 'La respuesta del Coach IA no es JSON válido.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const sanitizeList = (raw: unknown, fallback: string[]): string[] => {
    if (!Array.isArray(raw)) return fallback;
    const cleaned = raw
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map(v => v.trim().slice(0, 320))
      .slice(0, 5);
    return cleaned.length > 0 ? cleaned : fallback;
  };

  const headline =
    typeof obj.headline === 'string' && obj.headline.trim()
      ? obj.headline.trim().slice(0, 220)
      : `Diagnóstico de tus últimos ${windowDays} días de entrenamiento y nutrición`;

  const responsePayload: WeeklyCoachAnalysisResponse = {
    headline,
    strengths: sanitizeList(obj.strengths, [
      'Mantienes registro activo dentro de la plataforma para evaluar tu progreso real.',
    ]),
    adjustments: sanitizeList(obj.adjustments, [
      'Aumenta la constancia en el registro diario de comidas y sesiones para afinar las recomendaciones.',
    ]),
    nextWeekFocus: sanitizeList(obj.nextWeekFocus, [
      'Cumplir tus sesiones planificadas y registrar proteína e hidratación diariamente.',
    ]),
    generatedAt: new Date().toISOString(),
    windowStartDate: telemetry.windowStartDate,
    windowEndDate: telemetry.windowEndDate,
    metricsSnapshot: telemetry,
  };

  await upsertCachedAiAnalysis(
    actor.catalystUserId,
    cacheType,
    fingerprint,
    responsePayload as unknown as Record<string, unknown>
  );

  return {
    ...responsePayload,
    cached: false,
    hasCached: true,
  };
}

// ============================================================================
// AI Programming & Progression Coach:
//  1) generateRoutineWithGemini (POST /api/v1/ai/generate-routine)
//  2) generateRoutineCoachWithGemini (POST /api/v1/ai/routine-coach)
// ============================================================================

export type ValidRoutineGoal = 'hipertrofia' | 'fuerza' | 'recomposicion' | 'resistencia';
export type ValidExperienceLevel = 'principiante' | 'intermedio' | 'avanzado';
export type ValidMuscleGroup = MuscleSubgroup;

export interface AiGeneratedRoutineExerciseDraft {
  name: string;
  muscleGroup: ValidMuscleGroup;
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
  goal: ValidRoutineGoal;
  frequencyDays: number;
  description: string;
  days: AiGeneratedRoutineDayDraft[];
}

export interface AiRoutineCoachResponse {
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
  metricsSnapshot: Athlete28DayRoutineCoachContext;
  cached?: boolean;
  hasCached?: boolean;
}

export interface RoutineCoachOptions {
  forceRefresh?: boolean;
  cacheOnly?: boolean;
  windowDays?: 28 | 42;
}

export type RoutineCoachServiceResult =
  | (AiRoutineCoachResponse & { cached: boolean; hasCached: true })
  | { hasCached: false; cached: false };

const GENERATE_ROUTINE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    name: {
      type: Type.STRING,
      description: 'Nombre claro y profesional del programa semanal en español.',
    },
    goal: {
      type: Type.STRING,
      description: 'Uno de: hipertrofia, fuerza, recomposicion, resistencia.',
    },
    frequencyDays: {
      type: Type.NUMBER,
      description: 'Número de días efectivos de entrenamiento de fuerza a la semana (1-7).',
    },
    description: {
      type: Type.STRING,
      description: 'Resumen metodológico del microciclo (1-2 frases).',
    },
    days: {
      type: Type.ARRAY,
      description: 'Lista ordenada de los días del microciclo semanal.',
      items: {
        type: Type.OBJECT,
        properties: {
          dayNumber: {
            type: Type.NUMBER,
            description: 'Número correlativo del día (1, 2, 3...).',
          },
          name: {
            type: Type.STRING,
            description: 'Nombre corto de la sesión (ej. "Empuje (Pecho, Hombro, Tríceps)" o "Descanso / Fondo Running").',
          },
          isRestDay: {
            type: Type.BOOLEAN,
            description: 'true solo si el día no incluye trabajo de fuerza.',
          },
          focusDescription: {
            type: Type.STRING,
            description: 'Foco neuromuscular o de recuperación del día.',
          },
          exercises: {
            type: Type.ARRAY,
            description: 'Ejercicios prescritos en orden lógico (compuestos primero, accesorios después). Vacío si isRestDay es true.',
            items: {
              type: Type.OBJECT,
              properties: {
                name: {
                  type: Type.STRING,
                  description: 'Nombre canónico en español del ejercicio (ej. "Press de Banca Plano con Barra").',
                },
                muscleGroup: {
                  type: Type.STRING,
                  description: `Subgrupo muscular específico exacto. Uno de: ${MUSCLE_SUBGROUP_ORDER.join(', ')}.`,
                },
                sets: {
                  type: Type.NUMBER,
                  description: 'Número de series efectivas (entre 2 y 6).',
                },
                repRange: {
                  type: Type.STRING,
                  description: 'Rango de repeticiones en formato "min-max", por ejemplo "6-8" o "10-12".',
                },
                targetRir: {
                  type: Type.NUMBER,
                  description: 'Repeticiones en recámara objetivo (0 a 4).',
                },
                restSeconds: {
                  type: Type.NUMBER,
                  description: 'Descanso entre series en segundos (60 a 240).',
                },
                notes: {
                  type: Type.STRING,
                  description: 'Indicaciones técnicas breves de ejecución o progresión.',
                },
              },
              required: ['name', 'muscleGroup', 'sets', 'repRange', 'targetRir', 'restSeconds', 'notes'],
            },
          },
        },
        required: ['dayNumber', 'name', 'isRestDay', 'focusDescription', 'exercises'],
      },
    },
  },
  required: ['name', 'goal', 'frequencyDays', 'description', 'days'],
};

const ROUTINE_COACH_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    deloadRecommended: {
      type: Type.BOOLEAN,
      description: 'true si los últimos 28 días muestran fatiga acumulada, caída de RIR hacia 0, estancamiento sostenido o sobrecarga concurrente con running; false si puede seguir progresando.',
    },
    fatigueLevel: {
      type: Type.STRING,
      description: 'Nivel de fatiga estimada: exactamente "bajo", "moderado" o "alto".',
    },
    headline: {
      type: Type.STRING,
      description: 'Diagnóstico titular directo en español (máximo 20 palabras) citando la tendencia real.',
    },
    progressionInsights: {
      type: Type.ARRAY,
      description: 'De 3 a 5 recomendaciones concretas de progresión de carga, ajustes de RIR, o redistribución de volumen por grupo muscular.',
      items: { type: Type.STRING },
    },
    deloadProtocol: {
      type: Type.OBJECT,
      description: 'Protocolo práctico para una semana de descarga ejecutable sobre la rutina activa.',
      properties: {
        reason: {
          type: Type.STRING,
          description: 'Motivo fisiológico o de carga de trabajo que justifica el protocolo.',
        },
        volumeReductionPercent: {
          type: Type.NUMBER,
          description: 'Porcentaje recomendado de reducción de series efectivas (entre 30 y 50, típicamente 35 o 40).',
        },
        intensityNote: {
          type: Type.STRING,
          description: 'Pauta de intensidad/RIR durante la descarga (ej. mantener cargas base con RIR 3-4 sin llegar al fallo).',
        },
        durationDays: {
          type: Type.NUMBER,
          description: 'Duración recomendada del microciclo de descarga en días (típicamente 7).',
        },
      },
      required: ['reason', 'volumeReductionPercent', 'intensityNote', 'durationDays'],
    },
  },
  required: ['deloadRecommended', 'fatigueLevel', 'headline', 'progressionInsights', 'deloadProtocol'],
};

function normalizeRoutineGoal(rawGoal: unknown): ValidRoutineGoal {
  const s = typeof rawGoal === 'string' ? rawGoal.trim().toLowerCase() : '';
  if (s.includes('fuerz') || s === 'strength') return 'fuerza';
  if (s.includes('recomp') || s.includes('hibrid') || s.includes('híbrid')) return 'recomposicion';
  if (s.includes('resist') || s.includes('defin') || s.includes('endur')) return 'resistencia';
  return 'hipertrofia';
}

function normalizeExperienceLevel(rawLevel: unknown): ValidExperienceLevel {
  const s = typeof rawLevel === 'string' ? rawLevel.trim().toLowerCase() : '';
  if (s.includes('avanz') || s === 'advanced') return 'avanzado';
  if (s.includes('princ') || s.includes('begin') || s.includes('novat')) return 'principiante';
  return 'intermedio';
}

function normalizeMuscleGroup(rawMg: unknown, exerciseName?: string): ValidMuscleGroup {
  return normalizeMuscleSubgroup(typeof rawMg === 'string' ? rawMg : '', exerciseName);
}

function normalizeRepRange(rawRange: unknown): string {
  if (typeof rawRange === 'string') {
    const nums = rawRange.match(/\d+/g);
    if (nums && nums.length >= 2) {
      const min = Math.max(1, Math.min(50, Number(nums[0])));
      const max = Math.max(min, Math.min(60, Number(nums[1])));
      return `${min}-${max}`;
    }
    if (nums && nums.length === 1) {
      const val = Math.max(1, Math.min(50, Number(nums[0])));
      return `${val}-${val}`;
    }
  }
  return '8-12';
}

export async function generateRoutineWithGemini(
  actor: AuthoritativeActor,
  athleteService: AthleteDataService,
  input: {
    goal?: unknown;
    daysPerWeek?: unknown;
    experienceLevel?: unknown;
    focusNotes?: unknown;
  }
): Promise<AiGeneratedRoutineDraft> {
  const goal = normalizeRoutineGoal(input.goal);
  const experienceLevel = normalizeExperienceLevel(input.experienceLevel);
  const rawDays =
    typeof input.daysPerWeek === 'number'
      ? input.daysPerWeek
      : typeof input.daysPerWeek === 'string' && input.daysPerWeek.trim() !== ''
        ? Number(input.daysPerWeek)
        : 4;
  if (!Number.isFinite(rawDays) || rawDays < 1 || rawDays > 7) {
    throw new GeminiAiError(
      400,
      'INVALID_DAYS_PER_WEEK',
      'Los días por semana deben estar entre 1 y 7.'
    );
  }
  const daysPerWeek = Math.round(rawDays);

  const focusNotes =
    typeof input.focusNotes === 'string' ? input.focusNotes.trim().slice(0, 1000) : '';

  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(actor.catalystUserId);

  const [globalCatalog, personalItems] = await Promise.all([
    listGlobalExercises().catch(() => [] as GlobalExerciseRecord[]),
    athleteService.listPersonalExercises(actor).catch(() => []),
  ]);

  const personalCatalog = personalItems
    .map(item => {
      const p = (item.payload || {}) as Record<string, unknown>;
      const name = typeof p.name === 'string' ? p.name.trim() : '';
      if (!name) return null;
      return {
        id: String(p.id || item.entityId),
        name,
        muscleSubgroup: normalizeMuscleSubgroup(
          typeof p.muscleSubgroup === 'string' ? p.muscleSubgroup : undefined,
          name
        ),
        equipment: typeof p.equipment === 'string' ? p.equipment : 'Barra',
        defaultRestSeconds:
          typeof p.defaultRestSeconds === 'number' && Number.isFinite(p.defaultRestSeconds)
            ? p.defaultRestSeconds
            : 90,
        technicalNotes: typeof p.technicalNotes === 'string' ? p.technicalNotes : '',
        scope: 'personal' as const,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const unifiedCatalog = [
    ...personalCatalog,
    ...globalCatalog.map(ex => ({
      id: ex.id,
      name: ex.name,
      muscleSubgroup: ex.muscleSubgroup,
      equipment: ex.equipment,
      defaultRestSeconds: ex.defaultRestSeconds,
      technicalNotes: ex.technicalNotes,
      scope: 'global' as const,
    })),
  ];

  const catalogByNormalizedName = new Map(
    unifiedCatalog.map(ex => [ex.name.trim().toLowerCase(), ex] as const)
  );

  // Compact catalog digest grouped cleanly so Gemini prioritizes real exercises from Neon DB
  const catalogDigestLines: string[] = [];
  if (personalCatalog.length > 0) {
    catalogDigestLines.push(
      `Ejercicios personales del atleta (priorizar si encajan): ${personalCatalog
        .slice(0, 25)
        .map(ex => `${ex.name} [${ex.muscleSubgroup}]`)
        .join(' | ')}`
    );
  }
  const bySubgroup = new Map<MuscleSubgroup, string[]>();
  for (const ex of globalCatalog) {
    const list = bySubgroup.get(ex.muscleSubgroup) || [];
    if (list.length < 6) {
      list.push(ex.name);
      bySubgroup.set(ex.muscleSubgroup, list);
    }
  }
  for (const subgroup of MUSCLE_SUBGROUP_ORDER) {
    const names = bySubgroup.get(subgroup);
    if (names && names.length > 0) {
      catalogDigestLines.push(`- ${subgroup}: ${names.join(', ')}`);
    }
  }

  const systemInstruction = [
    'Eres un Arquitecto de Programación Deportiva y Ciencia del Entrenamiento (NSCA / hipertrofia basada en evidencia y entrenamiento híbrido con running).',
    'Diseña una rutina semanal realista, equilibrada en volumen por subgrupo muscular específico y lista para ejecutar en gimnasio.',
    'Reglas estrictas:',
    '- Prioriza usar exactamente los nombres del Catálogo Oficial de VigorCore (y los ejercicios personales del atleta si aplican) siempre que haya una opción adecuada.',
    `- Clasifica cada ejercicio usando EXACTAMENTE uno de los 15 subgrupos oficiales en muscleGroup: ${MUSCLE_SUBGROUP_ORDER.join(', ')}.`,
    '- Ordena cada sesión empezando por movimientos multiarticulares pesados (RIR 1-2, 120-180s descanso) seguidos de accesorios/aislamiento (RIR 1-2, 60-90s descanso).',
    '- Si el atleta menciona running o fondos (ej. sábado), distribuye la fatiga de piernas lejos del día de fondo largo o incluye el día correspondiente según corresponda.',
    '- Respeta exactamente el número de días de entrenamiento solicitados (puedes incluir días de descanso si la estructura semanal lo requiere, marcando isRestDay=true y exercises=[]).',
    '- Responde exclusivamente en español siguiendo el esquema JSON solicitado.',
    catalogDigestLines.length > 0 ? '\nCatálogo Oficial Disponible en Plataforma:\n' + catalogDigestLines.join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    `Objetivo principal: ${goal}`,
    `Días de entrenamiento por semana: ${daysPerWeek}`,
    `Nivel de experiencia: ${experienceLevel}`,
    `Preferencias y notas del atleta: ${focusNotes || 'Sin restricciones adicionales; equilibrar empuje, tracción y pierna.'}`,
  ].join('\n');

  const { text: rawText } = await generateContentWithModelFallback(
    ai,
    {
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: GENERATE_ROUTINE_SCHEMA,
        temperature: 0.35,
      },
    },
    'No se pudo generar el borrador de rutina con Gemini'
  );

  if (!rawText || !rawText.trim()) {
    throw new GeminiAiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini devolvió una respuesta vacía.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiAiError(502, 'GEMINI_INVALID_JSON', 'La rutina generada no es JSON válido.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const rawDayList = Array.isArray(obj.days) ? obj.days : [];

  const days: AiGeneratedRoutineDayDraft[] = rawDayList
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .slice(0, 7)
    .map((d, idx) => {
      const isRestDay = Boolean(d.isRestDay);
      const rawExercises = !isRestDay && Array.isArray(d.exercises) ? d.exercises : [];
      const exercises: AiGeneratedRoutineExerciseDraft[] = rawExercises
        .filter((ex): ex is Record<string, unknown> => Boolean(ex && typeof ex === 'object'))
        .slice(0, 12)
        .map(ex => {
          const exName =
            typeof ex.name === 'string' && ex.name.trim()
              ? ex.name.trim().slice(0, 120)
              : 'Ejercicio Principal';
          const catalogMatch = catalogByNormalizedName.get(exName.toLowerCase());
          const resolvedRest =
            typeof ex.restSeconds === 'number' && Number.isFinite(ex.restSeconds)
              ? Math.round(clampRound(ex.restSeconds, 30, 300, 0))
              : catalogMatch?.defaultRestSeconds ?? 90;
          const resolvedNotes =
            typeof ex.notes === 'string' && ex.notes.trim()
              ? ex.notes.trim().slice(0, 260)
              : catalogMatch?.technicalNotes || 'Ejecución controlada manteniendo técnica estricta.';
          return {
            name: catalogMatch?.name || exName,
            muscleGroup: catalogMatch?.muscleSubgroup || normalizeMuscleGroup(ex.muscleGroup, exName),
            sets: Math.round(clampRound(ex.sets, 1, 10, 0)),
            repRange: normalizeRepRange(ex.repRange),
            targetRir: clampRound(ex.targetRir, 0, 5, 1),
            restSeconds: resolvedRest,
            notes: resolvedNotes,
          };
        });

      const resolvedIsRest = isRestDay || exercises.length === 0;
      const dayNumber = Math.round(clampRound(d.dayNumber ?? idx + 1, 1, 14, 0));
      const dayName =
        typeof d.name === 'string' && d.name.trim()
          ? d.name.trim().slice(0, 120)
          : resolvedIsRest
            ? 'Descanso Activo'
            : `Sesión ${idx + 1}`;
      const focusDescription =
        typeof d.focusDescription === 'string' && d.focusDescription.trim()
          ? d.focusDescription.trim().slice(0, 180)
          : resolvedIsRest
            ? 'Recuperación activa y movilidad'
            : 'Fuerza e Hipertrofia';

      return {
        dayNumber,
        name: dayName,
        isRestDay: resolvedIsRest,
        focusDescription,
        exercises: resolvedIsRest ? [] : exercises,
      };
    });

  const trainingDaysCount = days.filter(d => !d.isRestDay && d.exercises.length > 0).length;
  if (days.length === 0 || trainingDaysCount === 0) {
    throw new GeminiAiError(
      502,
      'INVALID_GENERATED_ROUTINE',
      'El asistente IA no generó días de entrenamiento válidos. Intenta precisar tu solicitud.'
    );
  }

  return {
    name:
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim().slice(0, 180)
        : `Programa ${goal.charAt(0).toUpperCase() + goal.slice(1)} (${trainingDaysCount} días)`,
    goal: normalizeRoutineGoal(obj.goal || goal),
    frequencyDays: Math.max(1, Math.min(7, trainingDaysCount || daysPerWeek)),
    description:
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim().slice(0, 500)
        : `Rutina estructurada de ${trainingDaysCount} días enfocada en ${goal} para nivel ${experienceLevel}.`,
    days,
  };
}

export async function generateRoutineCoachWithGemini(
  actor: AuthoritativeActor,
  athleteService: AthleteDataService,
  options: RoutineCoachOptions = {}
): Promise<RoutineCoachServiceResult> {
  const windowDays: 28 | 42 = options.windowDays === 42 ? 42 : 28;
  const cacheType: AiAnalysisCacheType = 'routine_coach_28d';
  const forceRefresh = options.forceRefresh === true;
  const cacheOnly = options.cacheOnly === true;

  let fingerprint = await computeAthleteDataFingerprintFromPg(actor.catalystUserId, cacheType);
  let fallbackEntities: TelemetryRawEntity[] | null = null;

  if (!fingerprint) {
    const snapshot = await athleteService.hydrateAthleteWorkspace(actor, { maxPages: 50 });
    fallbackEntities = mapSnapshotToWeeklyTelemetryEntities(snapshot);
    fingerprint = computeAthleteDataFingerprintFromEntities(cacheType, fallbackEntities);
  }

  if (!forceRefresh && windowDays === 28) {
    const cached = await getCachedAiAnalysis<AiRoutineCoachResponse>(
      actor.catalystUserId,
      cacheType,
      fingerprint
    );
    if (cached && cached.payload && cached.payload.headline && cached.payload.deloadProtocol) {
      return {
        ...cached.payload,
        cached: true,
        hasCached: true,
      };
    }
  }

  if (cacheOnly) {
    return {
      hasCached: false,
      cached: false,
    };
  }

  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(actor.catalystUserId);

  const context = fallbackEntities
    ? summarize28DayRoutineCoachContextFromEntities(fallbackEntities, Date.now(), windowDays)
    : ((await get28DayRoutineCoachContextFromPg(actor.catalystUserId, Date.now(), windowDays)) ??
      summarize28DayRoutineCoachContextFromEntities([], Date.now(), windowDays));

  const systemInstruction = [
    `Head Coach de Programación, Sobrecarga y Fatiga VigorCore (${windowDays}d).`,
    'Analiza 100% del resumen compacto en español:',
    '- Criterios de descarga (deloadRecommended=true): RIR<=0.5 o RPE>8.8 sostenido, estancamiento/regresión múltiple en EJERCICIOS_ALL, pico abrupto de tonelaje + alto running/fondo, o 4+ sem densas; si RIR 1.5-3 con sobrecarga positiva o pocas sesiones, deloadRecommended=false entregando protocolo preventivo.',
    '- En progressionInsights evalúa equilibrio real de los 15 subgrupos (ejecutado vs plan) y sobrecarga por ejercicio citando kg, series/sem, % o km sin inventar cifras.',
  ].join('\n');

  const userPrompt = formatRoutineCoachCompactPrompt(context);

  const { text: rawText } = await generateContentWithModelFallback(
    ai,
    {
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: ROUTINE_COACH_SCHEMA,
        temperature: 0.25,
      },
    },
    'No se pudo analizar la progresión y fatiga con Gemini'
  );

  if (!rawText || !rawText.trim()) {
    throw new GeminiAiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini devolvió una respuesta vacía.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiAiError(502, 'GEMINI_INVALID_JSON', 'La respuesta del Coach de Progresión no es JSON válido.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const rawFatigue = typeof obj.fatigueLevel === 'string' ? obj.fatigueLevel.trim().toLowerCase() : '';
  const fatigueLevel: 'bajo' | 'moderado' | 'alto' =
    rawFatigue === 'alto' || rawFatigue === 'high'
      ? 'alto'
      : rawFatigue === 'bajo' || rawFatigue === 'low'
        ? 'bajo'
        : 'moderado';

  const deloadRecommended = Boolean(obj.deloadRecommended);

  const rawInsights = Array.isArray(obj.progressionInsights) ? obj.progressionInsights : [];
  const cleanedInsights = rawInsights
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(v => v.trim().slice(0, 340))
    .slice(0, 6);

  const progressionInsights =
    cleanedInsights.length > 0
      ? cleanedInsights
      : [
          'Registra RIR y cargas efectivas en tus sesiones principales para calibrar la sobrecarga doble con mayor precisión.',
        ];

  const rawProtocol =
    obj.deloadProtocol && typeof obj.deloadProtocol === 'object'
      ? (obj.deloadProtocol as Record<string, unknown>)
      : {};

  const volumeReductionPercent = Math.round(
    clampRound(rawProtocol.volumeReductionPercent ?? 35, 20, 60, 0)
  );
  const durationDays = Math.round(clampRound(rawProtocol.durationDays ?? 7, 5, 14, 0));

  const deloadProtocol = {
    reason:
      typeof rawProtocol.reason === 'string' && rawProtocol.reason.trim()
        ? rawProtocol.reason.trim().slice(0, 360)
        : deloadRecommended
          ? 'Reducción temporal de volumen para disipar fatiga neuromuscular y articular acumulada.'
          : 'Protocolo preventivo disponible si percibes fatiga articular o pérdida de rendimiento.',
    volumeReductionPercent,
    intensityNote:
      typeof rawProtocol.intensityNote === 'string' && rawProtocol.intensityNote.trim()
        ? rawProtocol.intensityNote.trim().slice(0, 320)
        : 'Mantén las cargas principales habituales reduciendo series efectivas y trabajando a RIR 3-4.',
    durationDays,
  };

  const responsePayload: AiRoutineCoachResponse = {
    deloadRecommended,
    fatigueLevel,
    headline:
      typeof obj.headline === 'string' && obj.headline.trim()
        ? obj.headline.trim().slice(0, 220)
        : `Diagnóstico de Progresión y Fatiga (Últimos ${windowDays} días)`,
    progressionInsights,
    deloadProtocol,
    generatedAt: new Date().toISOString(),
    windowStartDate: context.windowStartDate,
    windowEndDate: context.windowEndDate,
    metricsSnapshot: context,
  };

  if (windowDays === 28) {
    await upsertCachedAiAnalysis(
      actor.catalystUserId,
      cacheType,
      fingerprint,
      responsePayload as unknown as Record<string, unknown>
    );
  }

  return {
    ...responsePayload,
    cached: false,
    hasCached: true,
  };
}

export interface EstimatedFoodResponse {
  name: string;
  category: HybridFoodCategory;
  caloriesPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatsPer100g: number;
}

const FOOD_ESTIMATE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    name: {
      type: Type.STRING,
      description: 'Nombre limpio y estandarizado en español del alimento.',
    },
    category: {
      type: Type.STRING,
      description:
        "Categoría nutricional exacta: 'Proteínas', 'Carbohidratos', 'Grasas', 'Frutas y Verduras', 'Lácteos' u 'Otros'.",
    },
    caloriesPer100g: {
      type: Type.NUMBER,
      description: 'Calorías estimadas (kcal) por cada 100 gramos netos.',
    },
    proteinPer100g: {
      type: Type.NUMBER,
      description: 'Gramos de proteína por cada 100 gramos.',
    },
    carbsPer100g: {
      type: Type.NUMBER,
      description: 'Gramos de carbohidratos totales por cada 100 gramos.',
    },
    fatsPer100g: {
      type: Type.NUMBER,
      description: 'Gramos de grasa por cada 100 gramos.',
    },
  },
  required: [
    'name',
    'category',
    'caloriesPer100g',
    'proteinPer100g',
    'carbsPer100g',
    'fatsPer100g',
  ],
};

function normalizeEstimatedFoodCategory(raw: unknown): HybridFoodCategory {
  if (typeof raw !== 'string') return 'Otros';
  const trimmed = raw.trim();
  const exact = VALID_HYBRID_FOOD_CATEGORIES.find(
    c => c.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  if (lower.includes('prote')) return 'Proteínas';
  if (lower.includes('carbo') || lower.includes('cereal') || lower.includes('legum') || lower.includes('tuber')) {
    return 'Carbohidratos';
  }
  if (lower.includes('gras') || lower.includes('aceit') || lower.includes('fruto')) return 'Grasas';
  if (lower.includes('frut') || lower.includes('verdur') || lower.includes('hortal')) {
    return 'Frutas y Verduras';
  }
  if (lower.includes('lact') || lower.includes('láct') || lower.includes('queso') || lower.includes('leche')) {
    return 'Lácteos';
  }
  return 'Otros';
}

export async function estimateFoodWithGemini(
  uid: string,
  input: { name: unknown }
): Promise<EstimatedFoodResponse> {
  if (typeof input.name !== 'string') {
    throw new GeminiAiError(400, 'INVALID_FOOD_NAME', 'El nombre del alimento debe ser texto.');
  }

  const rawName = input.name.trim();
  if (rawName.length < 2 || rawName.length > 160) {
    throw new GeminiAiError(
      400,
      'INVALID_FOOD_NAME',
      'Escribe el nombre del alimento usando entre 2 y 160 caracteres.'
    );
  }

  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(uid);

  const systemInstruction = [
    'Eres un nutricionista deportivo experto en composición bromatológica (USDA SR Legacy, ICBF Colombia y tablas latinoamericanas).',
    'Tu tarea es estimar los macronutrientes y calorías por cada 100 gramos (o 100 ml si es bebida) del alimento solicitado.',
    'Reglas estrictas:',
    "- Clasifica 'category' EXACTAMENTE en una de estas 6 opciones: 'Proteínas', 'Carbohidratos', 'Grasas', 'Frutas y Verduras', 'Lácteos', 'Otros'.",
    '- Todos los valores deben corresponder estrictamente a 100 g netos comestibles.',
    '- Verifica coherencia fisiológica: caloriesPer100g ≈ proteinPer100g*4 + carbsPer100g*4 + fatsPer100g*9.',
    '- Responde exclusivamente en español siguiendo el esquema JSON solicitado.',
  ].join('\n');

  const userPrompt = `Estima la ficha nutricional por 100 g de este alimento: "${rawName}"`;

  const { text: rawText } = await generateContentWithModelFallback(
    ai,
    {
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: FOOD_ESTIMATE_SCHEMA,
        temperature: 0.15,
      },
    },
    'No se pudieron estimar los macros del alimento con Gemini'
  );

  if (!rawText || !rawText.trim()) {
    throw new GeminiAiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini devolvió una respuesta vacía.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiAiError(502, 'GEMINI_INVALID_JSON', 'La respuesta de Gemini no es JSON válido.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const proteinPer100g = clampRound(obj.proteinPer100g, 0, 100, 1);
  const carbsPer100g = clampRound(obj.carbsPer100g, 0, 100, 1);
  const fatsPer100g = clampRound(obj.fatsPer100g, 0, 100, 1);
  const rawCalories = clampRound(obj.caloriesPer100g, 0, 1000, 0);
  const fallbackKcal = Math.round(proteinPer100g * 4 + carbsPer100g * 4 + fatsPer100g * 9);
  const caloriesPer100g = rawCalories > 0 ? rawCalories : fallbackKcal;

  const cleanName =
    typeof obj.name === 'string' && obj.name.trim().length >= 2
      ? obj.name.trim().slice(0, 160)
      : rawName;

  return {
    name: cleanName,
    category: normalizeEstimatedFoodCategory(obj.category),
    caloriesPer100g,
    proteinPer100g,
    carbsPer100g,
    fatsPer100g,
  };
}
