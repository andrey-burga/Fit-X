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
  get14DayAthleteTelemetryFromPg,
  summarize14DayTelemetryFromEntities,
  type Athlete14DayTelemetry,
  type TelemetryRawEntity,
} from '../db/athleteAiTelemetryQueries.js';
import { redactSecretsFromString } from '../sdk/catalystSdkBridge.js';
import type { AthleteDataService } from './athleteDataService.js';
import type { AuthoritativeActor } from '../types/cleanSlate.js';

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
}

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

async function resolveAthleteTelemetry14d(
  actor: AuthoritativeActor,
  athleteService: AthleteDataService
): Promise<Athlete14DayTelemetry> {
  const pgTelemetry = await get14DayAthleteTelemetryFromPg(actor.catalystUserId);
  if (pgTelemetry) {
    return pgTelemetry;
  }

  // Fallback for non-PG unit test mode using authenticated partition snapshot
  const snapshot = await athleteService.hydrateAthleteWorkspace(actor, { maxPages: 5 });
  const entities: TelemetryRawEntity[] = [];

  if (snapshot.biometrics) {
    entities.push({
      entityType: 'BIOMETRICS',
      entityDate: '',
      createdAt: snapshot.profile.updatedAt,
      payload: snapshot.biometrics,
    });
  }
  const mapItems = (items: typeof snapshot.mealLogs) => {
    for (const item of items) {
      entities.push({
        entityType: item.entityType,
        entityDate: item.entityDateKey || '',
        createdAt: item.createdAt,
        payload: item.payload,
      });
    }
  };
  mapItems(snapshot.executedWorkouts);
  mapItems(snapshot.workoutSets);
  mapItems(snapshot.cardioSessions);
  mapItems(snapshot.mealLogs);
  mapItems(snapshot.dailyLogs);
  mapItems(snapshot.biometricLogs);

  return summarize14DayTelemetryFromEntities(entities);
}

export async function generateWeeklyCoachWithGemini(
  actor: AuthoritativeActor,
  athleteService: AthleteDataService
): Promise<WeeklyCoachAnalysisResponse> {
  const ai = getConfiguredGeminiClient();
  aiRateLimiter.consume(actor.catalystUserId);

  const telemetry = await resolveAthleteTelemetry14d(actor, athleteService);

  const systemInstruction = [
    'Eres el Head Coach de Fuerza, Running y Nutrición Deportiva de VigorCore.',
    'Analiza exclusivamente las métricas reales de los últimos 14 días del atleta y entrega retroalimentación directa, accionable y honesta en español.',
    'Reglas:',
    '- Cita cifras reales del resumen (kg, series, km, ritmo, kcal, proteína, litros de agua) sin inventar datos inexistentes.',
    '- Si faltan datos en algún pilar (ej. 0 sesiones de running o pocos días con comida registrada), indícalo constructivamente en adjustments o nextWeekFocus.',
    '- Mantén un tono profesional, claro y motivador sin tecnicismos innecesarios.',
  ].join('\n');

  const userPrompt = `Resumen real de los últimos 14 días (${telemetry.windowStartDate} a ${telemetry.windowEndDate}):\n${JSON.stringify(telemetry, null, 2)}`;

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
      : 'Diagnóstico de tus últimos 14 días de entrenamiento y nutrición';

  return {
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
}
