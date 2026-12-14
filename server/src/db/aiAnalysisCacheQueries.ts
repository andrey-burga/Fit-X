/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Per-User AI Analysis Cache & Automatic Fingerprint Invalidation
 *
 * Stores structured Gemini Coach outputs in Neon PostgreSQL (`ai_analysis_cache`)
 * keyed strictly by `(uid, analysis_type)` and invalidated automatically whenever
 * the count or `MAX(updated_at)` of the athlete's tracked entities changes.
 */

import crypto from 'node:crypto';
import { isDatabaseConfigured, query } from './neonPool.js';

export type AiAnalysisCacheType =
  | 'weekly_coach_14d'
  | 'weekly_coach_28d'
  | 'routine_coach_28d';

export const AI_FINGERPRINT_ENTITY_TYPES: readonly string[] = [
  'EXECUTED_WORKOUT',
  'WORKOUT_SET',
  'CARDIO_SESSION',
  'DAILY_LOG',
  'MEAL_LOG',
  'biometric_log',
  'BIOMETRICS',
  'training_routine',
  'WORKOUT_ROUTINE',
] as const;

export interface AiAnalysisCacheEntry<T = Record<string, unknown>> {
  uid: string;
  analysisType: AiAnalysisCacheType;
  dataFingerprint: string;
  payload: T;
  createdAt: string;
}

const inMemoryCache = new Map<string, AiAnalysisCacheEntry<object>>();

function memoryKey(uid: string, analysisType: AiAnalysisCacheType): string {
  return `${uid}::${analysisType}`;
}

export function resetAiAnalysisCacheMemoryForTests(): void {
  inMemoryCache.clear();
}

function hashFingerprintRaw(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function computeFingerprintFromGroupedCounts(
  analysisType: AiAnalysisCacheType,
  rows: ReadonlyArray<{ entityType: string; count: number; maxUpdatedAt: string }>,
  todayYmd = new Date().toISOString().slice(0, 10)
): string {
  const byType = new Map<string, { count: number; maxUpdatedAt: string }>();
  for (const r of rows) {
    byType.set(r.entityType, {
      count: Number.isFinite(r.count) ? r.count : 0,
      maxUpdatedAt: String(r.maxUpdatedAt || ''),
    });
  }

  const parts = AI_FINGERPRINT_ENTITY_TYPES.map(entityType => {
    const entry = byType.get(entityType);
    return `${entityType}:${entry?.count ?? 0}:${entry?.maxUpdatedAt ?? ''}`;
  });

  return hashFingerprintRaw(`v2|${analysisType}|${todayYmd}|${parts.join(';')}`);
}

export async function computeAthleteDataFingerprintFromPg(
  uid: string,
  analysisType: AiAnalysisCacheType,
  nowMs = Date.now()
): Promise<string | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const cleanUid = uid.trim();
  if (!cleanUid) {
    throw new Error('INVALID_UID_FOR_AI_CACHE');
  }

  const res = await query<{
    entity_type: string;
    cnt: number | string;
    max_updated: string | null;
  }>(
    `SELECT entity_type,
            COUNT(*)::int AS cnt,
            COALESCE(MAX(updated_at)::text, '') AS max_updated
     FROM user_entities
     WHERE uid = $1
       AND entity_type = ANY($2::text[])
     GROUP BY entity_type
     ORDER BY entity_type ASC`,
    [cleanUid, [...AI_FINGERPRINT_ENTITY_TYPES]]
  );

  const todayYmd = new Date(nowMs).toISOString().slice(0, 10);
  return computeFingerprintFromGroupedCounts(
    analysisType,
    res.rows.map((row: Record<string, any>) => ({
      entityType: String(row.entity_type),
      count: Number(row.cnt ?? 0),
      maxUpdatedAt: String(row.max_updated || ''),
    })),
    todayYmd
  );
}

export function computeAthleteDataFingerprintFromEntities(
  analysisType: AiAnalysisCacheType,
  entities: ReadonlyArray<{ entityType: string; updatedAt?: string; createdAt?: string }>,
  nowMs = Date.now()
): string {
  const grouped = new Map<string, { count: number; maxUpdatedAt: string }>();

  for (const entity of entities) {
    if (!AI_FINGERPRINT_ENTITY_TYPES.includes(entity.entityType)) continue;
    const ts = String(entity.updatedAt || entity.createdAt || '');
    const current = grouped.get(entity.entityType);
    if (!current) {
      grouped.set(entity.entityType, { count: 1, maxUpdatedAt: ts });
    } else {
      current.count += 1;
      if (ts > current.maxUpdatedAt) {
        current.maxUpdatedAt = ts;
      }
    }
  }

  const todayYmd = new Date(nowMs).toISOString().slice(0, 10);
  return computeFingerprintFromGroupedCounts(
    analysisType,
    [...grouped.entries()].map(([entityType, stats]) => ({
      entityType,
      count: stats.count,
      maxUpdatedAt: stats.maxUpdatedAt,
    })),
    todayYmd
  );
}

export async function getCachedAiAnalysis<T extends object>(
  uid: string,
  analysisType: AiAnalysisCacheType,
  expectedFingerprint: string
): Promise<AiAnalysisCacheEntry<T> | null> {
  const cleanUid = uid.trim();
  if (!cleanUid || !expectedFingerprint) return null;

  if (!isDatabaseConfigured()) {
    const entry = inMemoryCache.get(memoryKey(cleanUid, analysisType));
    if (!entry || entry.dataFingerprint !== expectedFingerprint) {
      return null;
    }
    return entry as AiAnalysisCacheEntry<T>;
  }

  const res = await query<{
    payload_json: T;
    data_fingerprint: string;
    created_at: Date | string;
  }>(
    `SELECT payload_json, data_fingerprint, created_at
     FROM ai_analysis_cache
     WHERE uid = $1
       AND analysis_type = $2
       AND data_fingerprint = $3
     LIMIT 1`,
    [cleanUid, analysisType, expectedFingerprint]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (!row.payload_json || typeof row.payload_json !== 'object') {
    return null;
  }

  return {
    uid: cleanUid,
    analysisType,
    dataFingerprint: String(row.data_fingerprint),
    payload: row.payload_json,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at || new Date().toISOString()),
  };
}

export async function upsertCachedAiAnalysis<T extends object>(
  uid: string,
  analysisType: AiAnalysisCacheType,
  dataFingerprint: string,
  payload: T
): Promise<void> {
  const cleanUid = uid.trim();
  if (!cleanUid || !dataFingerprint) return;

  const nowIso = new Date().toISOString();

  if (!isDatabaseConfigured()) {
    inMemoryCache.set(memoryKey(cleanUid, analysisType), {
      uid: cleanUid,
      analysisType,
      dataFingerprint,
      payload,
      createdAt: nowIso,
    });
    return;
  }

  await query(
    `INSERT INTO ai_analysis_cache (
      uid, analysis_type, data_fingerprint, payload_json, created_at
    ) VALUES ($1, $2, $3, $4::jsonb, NOW())
    ON CONFLICT (uid, analysis_type) DO UPDATE SET
      data_fingerprint = EXCLUDED.data_fingerprint,
      payload_json = EXCLUDED.payload_json,
      created_at = NOW()`,
    [cleanUid, analysisType, dataFingerprint, JSON.stringify(payload)]
  );
}
