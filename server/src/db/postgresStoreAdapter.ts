/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — PostgreSQL Store Adapter implementing `ICleanSlateNoSQLAdapter`
 *
 * Maps the 5 VigorCore Clean-Slate tables (`Users`, `UserData`, `AdminInvitations`,
 * `AuditLogs`, `SystemControl`) onto Neon PostgreSQL (`users`, `user_entities`,
 * `admin_invitations`, `audit_logs`, `system_control`) with:
 * - Strictly parameterized SQL queries (`$1, $2, ...`)
 * - Row-level ACID transactions (`SELECT ... FOR UPDATE`) for conditional writes & increments
 * - Strict `uid` partition isolation on `UserData` / `user_entities`
 * - Accurate numeric, boolean, JSONB, and ISO timestamp coercion
 */

import type { PoolClient } from 'pg';
import {
  CATALYST_PLATFORM_LIMITS,
  TABLE_SCHEMA_REGISTRY,
  type TableName,
} from '../types/cleanSlate.js';
import {
  assertCatalystItemSize,
  buildRealUpdateItemPayload,
  validateSchemaRegistryContracts,
  type ConditionExpr,
  type ICleanSlateNoSQLAdapter,
  type QueryIndexSpec,
  type QueryPageResult,
  type QueryTableSpec,
  type TableKey,
  type UpdateItemResult,
} from '../nosql/cleanSlateEngine.js';
import { buildRealNoSQLUpdateResponse } from '../nosql/catalystModularAdapter.js';
import { query, withTransaction } from './neonPool.js';

function stripKeyPrefix(value: string, prefix: string): string {
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function extractUidFromUserPk(pk: string): string {
  const clean = (pk || '').trim();
  if (!clean.startsWith('USER#')) {
    throw new Error(`USER_PARTITION_VIOLATION: Expected pk starting with 'USER#', got '${clean}'.`);
  }
  const uid = clean.slice('USER#'.length).trim();
  if (!uid) {
    throw new Error('USER_PARTITION_VIOLATION: Empty uid after USER# prefix.');
  }
  return uid;
}

function toIsoStringSafe(value: unknown, fallbackIso?: string): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value.trim();
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return fallbackIso ?? new Date().toISOString();
}

function toExpiresAtDate(ttlEpochSec: unknown): Date | null {
  if (typeof ttlEpochSec === 'number' && Number.isFinite(ttlEpochSec) && ttlEpochSec > 0) {
    return new Date(Math.floor(ttlEpochSec) * 1000);
  }
  return null;
}

function extractEntityDate(item: Record<string, any>): string {
  if (typeof item.entityDateKey === 'string' && item.entityDateKey.trim()) {
    const parts = item.entityDateKey.split('#');
    for (const part of parts) {
      if (/^\d{4}-\d{2}-\d{2}/.test(part)) {
        return part.slice(0, 10);
      }
    }
    return item.entityDateKey.slice(0, 64);
  }
  const created = toIsoStringSafe(item.createdAt, '');
  return created ? created.slice(0, 10) : '';
}

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[!%_]/g, ch => `!${ch}`) + '%';
}

function parsePaginationOffset(startKey: QueryTableSpec['startKey']): number {
  if (typeof startKey === 'string') {
    const trimmed = startKey.trim();
    if (/^\d+$/.test(trimmed)) {
      return Math.max(0, Number(trimmed));
    }
    if (trimmed) {
      try {
        const decoded = JSON.parse(Buffer.from(trimmed, 'base64url').toString('utf8')) as {
          offset?: unknown;
        };
        if (typeof decoded?.offset === 'number' && Number.isFinite(decoded.offset)) {
          return Math.max(0, Math.floor(decoded.offset));
        }
      } catch {
        return 0;
      }
    }
  }
  return 0;
}

function clampQueryLimit(limit?: number): number {
  return Math.min(
    limit && limit > 0 ? Math.floor(limit) : CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS,
    CATALYST_PLATFORM_LIMITS.MAX_QUERY_READ_ITEMS
  );
}

function isExpiredTtlItem(
  table: TableName,
  item: Record<string, any>,
  nowSec: number
): boolean {
  const ttlField = TABLE_SCHEMA_REGISTRY[table].ttlAttribute?.name;
  if (!ttlField) return false;
  const ttlVal = item[ttlField];
  if (typeof ttlVal === 'number' && Number.isFinite(ttlVal) && ttlVal <= nowSec) {
    return true;
  }
  return false;
}

function evaluateCondition(
  existing: Record<string, any> | undefined,
  cond?: ConditionExpr
): boolean {
  if (!cond) return true;
  switch (cond.type) {
    case 'attribute_exists':
      return Boolean(existing && existing[cond.attr] !== undefined);
    case 'attribute_not_exists':
      return !existing || existing[cond.attr] === undefined;
    case 'equals':
      return Boolean(existing && existing[cond.attr] === cond.value);
    case 'not_equals':
      return Boolean(existing && existing[cond.attr] !== cond.value);
    case 'lt':
      return Boolean(existing && typeof existing[cond.attr] === 'number' && existing[cond.attr] < cond.value);
    case 'lte':
      return Boolean(existing && typeof existing[cond.attr] === 'number' && existing[cond.attr] <= cond.value);
    case 'gt':
      return Boolean(existing && typeof existing[cond.attr] === 'number' && existing[cond.attr] > cond.value);
    case 'gte':
      return Boolean(existing && typeof existing[cond.attr] === 'number' && existing[cond.attr] >= cond.value);
    case 'between':
      return Boolean(
        existing &&
          existing[cond.attr] !== undefined &&
          existing[cond.attr] >= cond.low &&
          existing[cond.attr] <= cond.high
      );
    case 'begins_with':
      return Boolean(
        existing &&
          typeof existing[cond.attr] === 'string' &&
          String(existing[cond.attr]).startsWith(cond.prefix)
      );
    case 'in':
      return Boolean(existing && cond.values.includes(existing[cond.attr]));
    case 'and':
      return cond.conditions.every(c => evaluateCondition(existing, c));
    case 'or':
      return cond.conditions.some(c => evaluateCondition(existing, c));
    default:
      return false;
  }
}

function hydrateUserRow(row: {
  uid: string;
  email: string;
  display_name: string;
  role: string;
  role_version: number;
  session_epoch: number;
  status: string;
  email_verified: boolean;
  profile_json: Record<string, any> | null;
  created_at: Date | string;
  updated_at: Date | string;
}): Record<string, any> {
  const json = row.profile_json && typeof row.profile_json === 'object' ? { ...row.profile_json } : {};
  const uid = String(row.uid);
  const email = String(json.email ?? row.email);
  return {
    ...json,
    pk: typeof json.pk === 'string' && json.pk ? json.pk : `USER#${uid}`,
    uid,
    email,
    normalizedEmail: String(json.normalizedEmail ?? email.toLowerCase().trim()),
    displayName: String(json.displayName ?? row.display_name ?? ''),
    role: String(json.role ?? row.role),
    roleVersion: Number(json.roleVersion ?? row.role_version ?? 1),
    sessionEpoch: Number(json.sessionEpoch ?? row.session_epoch ?? 1),
    accountStatus: String(json.accountStatus ?? row.status ?? 'active'),
    emailVerified: Boolean(json.emailVerified ?? row.email_verified),
    createdAt: toIsoStringSafe(json.createdAt ?? row.created_at),
    updatedAt: toIsoStringSafe(json.updatedAt ?? row.updated_at),
  };
}

function validateKeyShape(table: TableName, key: TableKey): { pk: string; sk?: string } {
  const schema = TABLE_SCHEMA_REGISTRY[table];
  const pk = (key.pk || '').trim();
  if (!pk) {
    throw new Error(`MISSING_PK: Partition key '${schema.partitionKey}' is required for '${table}'.`);
  }
  if (schema.sortKey === null) {
    return { pk };
  }
  const sk = (key.sk || '').trim();
  if (!sk) {
    throw new Error(`MISSING_SK: Sort key '${schema.sortKey}' is required for '${table}'.`);
  }
  return { pk, sk };
}

export class PostgresStoreAdapter implements ICleanSlateNoSQLAdapter {
  constructor(
    private readonly nowEpochSecProvider: () => number = () => Math.floor(Date.now() / 1000)
  ) {
    validateSchemaRegistryContracts();
  }

  private async fetchActiveRowWithClient(
    client: PoolClient | undefined,
    table: TableName,
    key: TableKey,
    forUpdate: boolean
  ): Promise<Record<string, any> | undefined> {
    const cleanKey = validateKeyShape(table, key);
    const lockClause = forUpdate ? ' FOR UPDATE' : '';
    const runQuery = <R extends Record<string, any>>(sql: string, params: unknown[]) =>
      client ? client.query<R>(sql, params) : query<R>(sql, params);

    const nowSec = this.nowEpochSecProvider();

    switch (table) {
      case 'Users': {
        const uid = extractUidFromUserPk(cleanKey.pk);
        const res = await runQuery<{
          uid: string;
          email: string;
          display_name: string;
          role: string;
          role_version: number;
          session_epoch: number;
          status: string;
          email_verified: boolean;
          profile_json: Record<string, any>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT uid, email, display_name, role, role_version, session_epoch, status, email_verified, profile_json, created_at, updated_at
           FROM users WHERE uid = $1${lockClause}`,
          [uid]
        );
        if (res.rows.length === 0) return undefined;
        return hydrateUserRow(res.rows[0]);
      }

      case 'UserData': {
        const uid = extractUidFromUserPk(cleanKey.pk);
        const res = await runQuery<{ payload: Record<string, any> }>(
          `SELECT payload FROM user_entities WHERE pk = $1 AND sk = $2 AND uid = $3${lockClause}`,
          [cleanKey.pk, cleanKey.sk!, uid]
        );
        if (res.rows.length === 0) return undefined;
        return structuredClone(res.rows[0].payload);
      }

      case 'AdminInvitations': {
        const inviteId = stripKeyPrefix(cleanKey.pk, 'INVITE#');
        const res = await runQuery<{ payload: Record<string, any> }>(
          `SELECT payload FROM admin_invitations WHERE invite_id = $1${lockClause}`,
          [inviteId]
        );
        if (res.rows.length === 0) return undefined;
        const item = structuredClone(res.rows[0].payload);
        if (isExpiredTtlItem('AdminInvitations', item, nowSec)) return undefined;
        return item;
      }

      case 'AuditLogs': {
        const monthKey = stripKeyPrefix(cleanKey.pk, 'AUDIT#');
        const res = await runQuery<{ payload: Record<string, any> }>(
          `SELECT payload FROM audit_logs WHERE month_key = $1 AND payload->>'sk' = $2${lockClause}`,
          [monthKey, cleanKey.sk!]
        );
        if (res.rows.length === 0) return undefined;
        return structuredClone(res.rows[0].payload);
      }

      case 'SystemControl': {
        const res = await runQuery<{ payload: Record<string, any> }>(
          `SELECT payload FROM system_control WHERE ctrl_key = $1${lockClause}`,
          [cleanKey.pk]
        );
        if (res.rows.length === 0) return undefined;
        const item = structuredClone(res.rows[0].payload);
        if (isExpiredTtlItem('SystemControl', item, nowSec)) return undefined;
        return item;
      }
    }
  }

  private async upsertRowWithClient(
    client: PoolClient,
    table: TableName,
    rawItem: Record<string, any>
  ): Promise<void> {
    const item = structuredClone(rawItem);
    assertCatalystItemSize(item);

    switch (table) {
      case 'Users': {
        const pk = String(item.pk || '').trim();
        const uid = String(item.uid || extractUidFromUserPk(pk)).trim();
        if (pk && pk !== `USER#${uid}`) {
          throw new Error('USER_UID_ISOLATION_VIOLATION: Users.pk must equal USER#<uid>.');
        }
        const emailNormalized = String(
          item.normalizedEmail || item.email || ''
        )
          .toLowerCase()
          .trim();
        const createdAt = toIsoStringSafe(item.createdAt);
        const updatedAt = toIsoStringSafe(item.updatedAt, createdAt);
        await client.query(
          `INSERT INTO users (
             uid, email, display_name, role, role_version, session_epoch,
             status, email_verified, profile_json, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz, $11::timestamptz)
           ON CONFLICT (uid) DO UPDATE SET
             email = EXCLUDED.email,
             display_name = EXCLUDED.display_name,
             role = EXCLUDED.role,
             role_version = EXCLUDED.role_version,
             session_epoch = EXCLUDED.session_epoch,
             status = EXCLUDED.status,
             email_verified = EXCLUDED.email_verified,
             profile_json = EXCLUDED.profile_json,
             updated_at = EXCLUDED.updated_at`,
          [
            uid,
            emailNormalized,
            String(item.displayName || ''),
            String(item.role || 'athlete'),
            Number(item.roleVersion ?? 1),
            Number(item.sessionEpoch ?? 1),
            String(item.accountStatus || 'active'),
            Boolean(item.emailVerified),
            JSON.stringify(item),
            createdAt,
            updatedAt,
          ]
        );
        return;
      }

      case 'UserData': {
        const pk = String(item.pk || '').trim();
        const sk = String(item.sk || '').trim();
        const uidFromPk = extractUidFromUserPk(pk);
        const uid = String(item.uid || uidFromPk).trim();
        if (uid !== uidFromPk) {
          throw new Error(
            'USERDATA_UID_ISOLATION_VIOLATION: Item uid does not match USER#<uid> partition key.'
          );
        }
        if (!sk) {
          throw new Error('MISSING_SK: UserData item requires non-empty sk.');
        }
        const entityType = String(item.entityType || 'UNKNOWN');
        const entityDate = extractEntityDate(item);
        const createdAt = toIsoStringSafe(item.createdAt);
        const updatedAt = toIsoStringSafe(item.updatedAt, createdAt);
        await client.query(
          `INSERT INTO user_entities (
             pk, sk, uid, entity_type, entity_date, payload, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, $8::timestamptz)
           ON CONFLICT (pk, sk) DO UPDATE SET
             entity_type = EXCLUDED.entity_type,
             entity_date = EXCLUDED.entity_date,
             payload = EXCLUDED.payload,
             updated_at = EXCLUDED.updated_at
           WHERE user_entities.uid = EXCLUDED.uid`,
          [
            pk,
            sk,
            uid,
            entityType,
            entityDate,
            JSON.stringify(item),
            createdAt,
            updatedAt,
          ]
        );
        return;
      }

      case 'AdminInvitations': {
        const pk = String(item.pk || '').trim();
        const inviteId = String(item.inviteId || stripKeyPrefix(pk, 'INVITE#')).trim();
        const emailNormalized = String(item.emailNormalized || '').toLowerCase().trim();
        const role = String(item.targetRole || 'athlete');
        const status = String(item.status || 'pending');
        const tokenHash = String(item.tokenHash || '');
        const expiresAt = toExpiresAtDate(item.expiresAtEpochSec ?? item.ttlEpochSec);
        const createdAt = toIsoStringSafe(item.createdAt);
        await client.query(
          `INSERT INTO admin_invitations (
             invite_id, email, role, status, token_hash, expires_at, payload, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb, $8::timestamptz)
           ON CONFLICT (invite_id) DO UPDATE SET
             email = EXCLUDED.email,
             role = EXCLUDED.role,
             status = EXCLUDED.status,
             token_hash = EXCLUDED.token_hash,
             expires_at = EXCLUDED.expires_at,
             payload = EXCLUDED.payload`,
          [
            inviteId,
            emailNormalized,
            role,
            status,
            tokenHash,
            expiresAt ? expiresAt.toISOString() : null,
            JSON.stringify(item),
            createdAt,
          ]
        );
        return;
      }

      case 'AuditLogs': {
        const pk = String(item.pk || '').trim();
        const eventId = String(item.eventId || '').trim();
        if (!eventId) {
          throw new Error('MISSING_AUDIT_EVENT_ID: AuditLogs item requires eventId.');
        }
        const monthKey = stripKeyPrefix(pk, 'AUDIT#');
        const actorUid = String(item.actorUid || '');
        const targetUid = String(item.targetUid || '');
        const action = String(item.action || '');
        const createdAt = toIsoStringSafe(item.timestamp);
        await client.query(
          `INSERT INTO audit_logs (
             event_id, month_key, actor_uid, target_uid, action, payload, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
           ON CONFLICT (event_id) DO UPDATE SET
             month_key = EXCLUDED.month_key,
             actor_uid = EXCLUDED.actor_uid,
             target_uid = EXCLUDED.target_uid,
             action = EXCLUDED.action,
             payload = EXCLUDED.payload`,
          [
            eventId,
            monthKey,
            actorUid,
            targetUid,
            action,
            JSON.stringify(item),
            createdAt,
          ]
        );
        return;
      }

      case 'SystemControl': {
        const ctrlKey = String(item.pk || '').trim();
        if (!ctrlKey) {
          throw new Error('MISSING_CTRL_KEY: SystemControl item requires pk.');
        }
        const expiresAt = toExpiresAtDate(item.ttlEpochSec);
        const updatedAt = toIsoStringSafe(item.updatedAt ?? item.issuedAt);
        await client.query(
          `INSERT INTO system_control (ctrl_key, payload, expires_at, updated_at)
           VALUES ($1, $2::jsonb, $3::timestamptz, $4::timestamptz)
           ON CONFLICT (ctrl_key) DO UPDATE SET
             payload = EXCLUDED.payload,
             expires_at = EXCLUDED.expires_at,
             updated_at = EXCLUDED.updated_at`,
          [
            ctrlKey,
            JSON.stringify(item),
            expiresAt ? expiresAt.toISOString() : null,
            updatedAt,
          ]
        );
        return;
      }
    }
  }

  async fetchItem<T extends Record<string, any>>(
    table: TableName,
    key: TableKey,
    _options?: { consistent_read?: boolean }
  ): Promise<T | null> {
    const row = await this.fetchActiveRowWithClient(undefined, table, key, false);
    return row ? (row as T) : null;
  }

  async insertItem<T extends Record<string, any>>(
    table: TableName,
    item: T,
    condition?: ConditionExpr
  ): Promise<{ inserted: boolean; conditionIgnoredBecauseAbsent?: boolean; error?: string }> {
    assertCatalystItemSize(item);
    const schema = TABLE_SCHEMA_REGISTRY[table];
    const pk = String(item[schema.partitionKey] || '').trim();
    const sk = schema.sortKey ? String(item[schema.sortKey] || '').trim() : undefined;
    validateKeyShape(table, { pk, sk });

    return withTransaction(async client => {
      if (condition) {
        const activeExisting = await this.fetchActiveRowWithClient(client, table, { pk, sk }, true);
        if (!activeExisting) {
          await this.upsertRowWithClient(client, table, item);
          return { inserted: true, conditionIgnoredBecauseAbsent: true };
        }
        if (!evaluateCondition(activeExisting, condition)) {
          return { inserted: false, error: 'ConditionMismatch' };
        }
      }
      await this.upsertRowWithClient(client, table, item);
      return { inserted: true };
    });
  }

  async insertBatch<T extends Record<string, any>>(
    table: TableName,
    items: T[]
  ): Promise<{ count: number; batchCalls: number }> {
    if (items.length === 0) {
      return { count: 0, batchCalls: 0 };
    }
    let count = 0;
    let batchCalls = 0;
    for (let i = 0; i < items.length; i += CATALYST_PLATFORM_LIMITS.MAX_BATCH_WRITE_ITEMS) {
      const chunk = items.slice(i, i + CATALYST_PLATFORM_LIMITS.MAX_BATCH_WRITE_ITEMS);
      batchCalls++;
      await withTransaction(async client => {
        for (const item of chunk) {
          await this.upsertRowWithClient(client, table, item);
          count++;
        }
      });
    }
    return { count, batchCalls };
  }

  async updateItem<T extends Record<string, any>>(
    table: TableName,
    key: TableKey,
    updates: Partial<T>,
    condition?: ConditionExpr,
    increments?: Record<string, number>
  ): Promise<UpdateItemResult<T>> {
    const sdkPayload = buildRealUpdateItemPayload(
      table,
      [key],
      updates as Record<string, unknown>,
      condition,
      increments
    );

    const outcome = await withTransaction(async client => {
      const activeExisting = await this.fetchActiveRowWithClient(client, table, key, true);
      if (!activeExisting) {
        return { kind: 'CriteriaMismatch' as const };
      }
      if (condition && !evaluateCondition(activeExisting, condition)) {
        return { kind: 'ConditionMismatch' as const };
      }

      const nextItem: Record<string, any> = structuredClone(activeExisting);
      for (const [k, v] of Object.entries(updates)) {
        if (v === undefined) {
          delete nextItem[k];
        } else {
          nextItem[k] = structuredClone(v);
        }
      }
      if (increments) {
        for (const [k, delta] of Object.entries(increments)) {
          nextItem[k] = Number(nextItem[k] ?? 0) + delta;
        }
      }

      await this.upsertRowWithClient(client, table, nextItem);
      return {
        kind: 'Success' as const,
        item: nextItem as T,
        oldItem: activeExisting,
      };
    });

    if (outcome.kind !== 'Success') {
      return {
        updated: false,
        status: outcome.kind,
        httpStatus: 200,
        response: await buildRealNoSQLUpdateResponse(table, sdkPayload, outcome.kind),
        payload: sdkPayload,
        error: outcome.kind,
      };
    }

    return {
      updated: true,
      status: 'Success',
      httpStatus: 200,
      response: await buildRealNoSQLUpdateResponse(
        table,
        sdkPayload,
        'Success',
        outcome.item,
        outcome.oldItem
      ),
      payload: sdkPayload,
      item: outcome.item,
    };
  }

  async deleteItem(
    table: TableName,
    key: TableKey,
    condition?: ConditionExpr
  ): Promise<{ deleted: boolean; error?: string }> {
    const cleanKey = validateKeyShape(table, key);
    return withTransaction(async client => {
      const existing = await this.fetchActiveRowWithClient(client, table, cleanKey, Boolean(condition));
      if (condition && !evaluateCondition(existing, condition)) {
        return { deleted: false, error: 'ConditionMismatch' };
      }
      if (!existing) {
        return { deleted: false };
      }

      switch (table) {
        case 'Users': {
          const uid = extractUidFromUserPk(cleanKey.pk);
          const del = await client.query('DELETE FROM users WHERE uid = $1', [uid]);
          return { deleted: (del.rowCount ?? 0) > 0 };
        }
        case 'UserData': {
          const uid = extractUidFromUserPk(cleanKey.pk);
          const del = await client.query(
            'DELETE FROM user_entities WHERE pk = $1 AND sk = $2 AND uid = $3',
            [cleanKey.pk, cleanKey.sk!, uid]
          );
          return { deleted: (del.rowCount ?? 0) > 0 };
        }
        case 'AdminInvitations': {
          const inviteId = stripKeyPrefix(cleanKey.pk, 'INVITE#');
          const del = await client.query('DELETE FROM admin_invitations WHERE invite_id = $1', [inviteId]);
          return { deleted: (del.rowCount ?? 0) > 0 };
        }
        case 'AuditLogs': {
          const monthKey = stripKeyPrefix(cleanKey.pk, 'AUDIT#');
          const del = await client.query(
            "DELETE FROM audit_logs WHERE month_key = $1 AND payload->>'sk' = $2",
            [monthKey, cleanKey.sk!]
          );
          return { deleted: (del.rowCount ?? 0) > 0 };
        }
        case 'SystemControl': {
          const del = await client.query('DELETE FROM system_control WHERE ctrl_key = $1', [cleanKey.pk]);
          return { deleted: (del.rowCount ?? 0) > 0 };
        }
      }
    });
  }

  async deleteBatch(
    table: TableName,
    keys: TableKey[]
  ): Promise<{ count: number; batchCalls: number }> {
    if (keys.length === 0) {
      return { count: 0, batchCalls: 0 };
    }
    let count = 0;
    let batchCalls = 0;
    for (let i = 0; i < keys.length; i += CATALYST_PLATFORM_LIMITS.MAX_BATCH_WRITE_ITEMS) {
      const chunk = keys.slice(i, i + CATALYST_PLATFORM_LIMITS.MAX_BATCH_WRITE_ITEMS);
      batchCalls++;
      for (const key of chunk) {
        const res = await this.deleteItem(table, key);
        if (res.deleted) count++;
      }
    }
    return { count, batchCalls };
  }

  private buildSortClause(
    sortSqlExpr: string,
    spec: QueryTableSpec,
    params: unknown[]
  ): { whereFragment: string; orderClause: string } {
    const clauses: string[] = [];
    if (spec.sortKeyEquals !== undefined) {
      params.push(spec.sortKeyEquals);
      clauses.push(`${sortSqlExpr} = $${params.length}`);
    } else if (spec.sortKeyPrefix !== undefined) {
      params.push(escapeLikePrefix(spec.sortKeyPrefix));
      clauses.push(`${sortSqlExpr} LIKE $${params.length} ESCAPE '!'`);
    } else if (spec.sortKeyBetween !== undefined) {
      params.push(spec.sortKeyBetween[0], spec.sortKeyBetween[1]);
      clauses.push(`${sortSqlExpr} >= $${params.length - 1} AND ${sortSqlExpr} <= $${params.length}`);
    }
    const dir = spec.scanDescending ? 'DESC' : 'ASC';
    return {
      whereFragment: clauses.length > 0 ? ` AND ${clauses.join(' AND ')}` : '',
      orderClause: ` ORDER BY ${sortSqlExpr} ${dir}`,
    };
  }

  async queryTable<T extends Record<string, any>>(
    table: TableName,
    spec: QueryTableSpec
  ): Promise<QueryPageResult<T>> {
    if (!spec.partitionKeyValue || spec.partitionKeyValue.trim() === '') {
      throw new Error(`FORBIDDEN_TABLE_SCAN: queryTable('${table}') requires an exact partition key value.`);
    }

    const offset = parsePaginationOffset(spec.startKey);
    const limit = clampQueryLimit(spec.limit);
    const fetchLimit = limit + 1;
    const nowSec = this.nowEpochSecProvider();

    let rows: Record<string, any>[] = [];

    switch (table) {
      case 'Users': {
        const uid = extractUidFromUserPk(spec.partitionKeyValue);
        const res = await query<{
          uid: string;
          email: string;
          display_name: string;
          role: string;
          role_version: number;
          session_epoch: number;
          status: string;
          email_verified: boolean;
          profile_json: Record<string, any>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT uid, email, display_name, role, role_version, session_epoch, status, email_verified, profile_json, created_at, updated_at
           FROM users WHERE uid = $1 LIMIT $2 OFFSET $3`,
          [uid, fetchLimit, offset]
        );
        rows = res.rows.map(hydrateUserRow);
        break;
      }

      case 'UserData': {
        const uid = extractUidFromUserPk(spec.partitionKeyValue);
        const params: unknown[] = [spec.partitionKeyValue, uid];
        const { whereFragment, orderClause } = this.buildSortClause('sk', spec, params);
        params.push(fetchLimit, offset);
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM user_entities
           WHERE pk = $1 AND uid = $2${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
        break;
      }

      case 'AdminInvitations': {
        const inviteId = stripKeyPrefix(spec.partitionKeyValue, 'INVITE#');
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM admin_invitations
           WHERE invite_id = $1 AND (expires_at IS NULL OR expires_at > to_timestamp($2))
           LIMIT $3 OFFSET $4`,
          [inviteId, nowSec, fetchLimit, offset]
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload).filter((item: Record<string, any>) => !isExpiredTtlItem('AdminInvitations', item, nowSec));
        break;
      }

      case 'AuditLogs': {
        const monthKey = stripKeyPrefix(spec.partitionKeyValue, 'AUDIT#');
        const params: unknown[] = [monthKey];
        const { whereFragment, orderClause } = this.buildSortClause("(payload->>'sk')", spec, params);
        params.push(fetchLimit, offset);
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM audit_logs
           WHERE month_key = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
        break;
      }

      case 'SystemControl': {
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM system_control
           WHERE ctrl_key = $1 AND (expires_at IS NULL OR expires_at > to_timestamp($2))
           LIMIT $3 OFFSET $4`,
          [spec.partitionKeyValue, nowSec, fetchLimit, offset]
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload).filter((item: Record<string, any>) => !isExpiredTtlItem('SystemControl', item, nowSec));
        break;
      }
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: sliced as T[],
      nextStartKey: hasMore ? String(offset + limit) : undefined,
    };
  }

  async queryIndex<T extends Record<string, any>>(
    table: TableName,
    spec: QueryIndexSpec
  ): Promise<QueryPageResult<T>> {
    if (!spec.partitionKeyValue || spec.partitionKeyValue.trim() === '') {
      throw new Error(`FORBIDDEN_INDEX_SCAN: queryIndex('${table}', '${spec.indexName}') requires a partition key value.`);
    }
    const schema = TABLE_SCHEMA_REGISTRY[table];
    const idx = schema.secondaryIndexes.find(i => i.indexName === spec.indexName);
    if (!idx) {
      throw new Error(`UNDEFINED_SECONDARY_INDEX: Index '${spec.indexName}' is not defined on table '${table}'.`);
    }

    const offset = parsePaginationOffset(spec.startKey);
    const limit = clampQueryLimit(spec.limit);
    const fetchLimit = limit + 1;
    const nowSec = this.nowEpochSecProvider();

    let rows: Record<string, any>[] = [];

    if (table === 'Users') {
      if (idx.indexName === 'GSI_Email') {
        const res = await query<{
          uid: string;
          email: string;
          display_name: string;
          role: string;
          role_version: number;
          session_epoch: number;
          status: string;
          email_verified: boolean;
          profile_json: Record<string, any>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT uid, email, display_name, role, role_version, session_epoch, status, email_verified, profile_json, created_at, updated_at
           FROM users WHERE email = $1 LIMIT $2 OFFSET $3`,
          [spec.partitionKeyValue.toLowerCase().trim(), fetchLimit, offset]
        );
        rows = res.rows.map(hydrateUserRow);
      } else if (idx.indexName === 'GSI_Directory') {
        const params: unknown[] = [spec.partitionKeyValue];
        const { whereFragment, orderClause } = this.buildSortClause(
          "COALESCE(profile_json->>'createdAt', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'))",
          spec,
          params
        );
        params.push(fetchLimit, offset);
        const res = await query<{
          uid: string;
          email: string;
          display_name: string;
          role: string;
          role_version: number;
          session_epoch: number;
          status: string;
          email_verified: boolean;
          profile_json: Record<string, any>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT uid, email, display_name, role, role_version, session_epoch, status, email_verified, profile_json, created_at, updated_at
           FROM users
           WHERE profile_json->>'directorySegment' = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map(hydrateUserRow);
      } else if (idx.indexName === 'GSI_RoleStatus') {
        const params: unknown[] = [spec.partitionKeyValue];
        const { whereFragment, orderClause } = this.buildSortClause('status', spec, params);
        params.push(fetchLimit, offset);
        const res = await query<{
          uid: string;
          email: string;
          display_name: string;
          role: string;
          role_version: number;
          session_epoch: number;
          status: string;
          email_verified: boolean;
          profile_json: Record<string, any>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT uid, email, display_name, role, role_version, session_epoch, status, email_verified, profile_json, created_at, updated_at
           FROM users
           WHERE role = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map(hydrateUserRow);
      }
    } else if (table === 'UserData' && idx.indexName === 'GSI_UserEntityDate') {
      const uid = extractUidFromUserPk(spec.partitionKeyValue);
      const params: unknown[] = [spec.partitionKeyValue, uid];
      const { whereFragment, orderClause } = this.buildSortClause(
        "(payload->>'entityDateKey')",
        spec,
        params
      );
      params.push(fetchLimit, offset);
      const res = await query<{ payload: Record<string, any> }>(
        `SELECT payload FROM user_entities
         WHERE pk = $1 AND uid = $2${whereFragment}${orderClause}
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
       rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
    } else if (table === 'AdminInvitations' && idx.indexName === 'GSI_InviteEmailStatus') {
      const params: unknown[] = [spec.partitionKeyValue.toLowerCase().trim(), nowSec];
      const { whereFragment, orderClause } = this.buildSortClause('status', spec, params);
      params.push(fetchLimit, offset);
      const res = await query<{ payload: Record<string, any> }>(
        `SELECT payload FROM admin_invitations
         WHERE email = $1 AND (expires_at IS NULL OR expires_at > to_timestamp($2))${whereFragment}${orderClause}
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload).filter((item: Record<string, any>) => !isExpiredTtlItem('AdminInvitations', item, nowSec));
    } else if (table === 'AuditLogs') {
      if (idx.indexName === 'GSI_AuditActor') {
        const params: unknown[] = [spec.partitionKeyValue];
        const { whereFragment, orderClause } = this.buildSortClause("(payload->>'timestamp')", spec, params);
        params.push(fetchLimit, offset);
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM audit_logs
           WHERE actor_uid = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
      } else if (idx.indexName === 'GSI_AuditTarget') {
        const params: unknown[] = [spec.partitionKeyValue];
        const { whereFragment, orderClause } = this.buildSortClause("(payload->>'timestamp')", spec, params);
        params.push(fetchLimit, offset);
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM audit_logs
           WHERE target_uid = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
      } else if (idx.indexName === 'GSI_GlobalChronology') {
        const params: unknown[] = [spec.partitionKeyValue];
        const { whereFragment, orderClause } = this.buildSortClause(
          "(payload->>'globalChronologyKey')",
          spec,
          params
        );
        params.push(fetchLimit, offset);
        const res = await query<{ payload: Record<string, any> }>(
          `SELECT payload FROM audit_logs
           WHERE payload->>'auditPeriodBucket' = $1${whereFragment}${orderClause}
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );
        rows = res.rows.map((r: { payload: Record<string, any> }) => r.payload);
      }
    }

    const hasMore = rows.length > limit;
    let sliced = hasMore ? rows.slice(0, limit) : rows;

    if (idx.projection === 'SPECIFIC_ATTRIBUTES' && idx.projectedAttributes) {
      const allowed = new Set(idx.projectedAttributes);
      sliced = sliced.map((item: Record<string, any>) => {
        const projected: Record<string, any> = {};
        for (const k of Object.keys(item)) {
          if (allowed.has(k)) projected[k] = item[k];
        }
        return projected;
      });
    }

    return {
      items: sliced as T[],
      nextStartKey: hasMore ? String(offset + limit) : undefined,
    };
  }

  /**
   * Atomically marks a single training routine as active (`isActive: true, isDefault: true`)
   * and deactivates all other `ROUTINE#*` entries for `uid` within one PostgreSQL transaction.
   */
  async setActiveTrainingRoutine(
    uid: string,
    routineId: string
  ): Promise<{ activeRoutine: Record<string, any> | null; routines: Array<Record<string, any>> }> {
    const cleanUid = uid.trim();
    const cleanRoutineId = routineId.trim();
    if (!cleanUid || !cleanRoutineId) {
      throw new Error('INVALID_ROUTINE_ACTIVATION_ARGS: uid and routineId are required.');
    }
    const pk = `USER#${cleanUid}`;
    const nowIso = new Date().toISOString();

    return withTransaction(async client => {
      const res = await client.query<{
        sk: string;
        payload: Record<string, any>;
      }>(
        `SELECT sk, payload
         FROM user_entities
         WHERE pk = $1 AND uid = $2 AND sk LIKE 'ROUTINE!#%' ESCAPE '!'
         ORDER BY sk ASC
         FOR UPDATE`,
        [pk, cleanUid]
      );

      const targetSk = `ROUTINE#${cleanRoutineId}`;
      if (!res.rows.some((row: { sk: string }) => row.sk === targetSk)) {
        return { activeRoutine: null, routines: [] };
      }

      let activeRoutine: Record<string, any> | null = null;
      const routines: Array<Record<string, any>> = [];

      for (const row of res.rows) {
        const isTarget = row.sk === targetSk;
        const entityId = row.sk.slice('ROUTINE#'.length);
        const existingPayload = row.payload && typeof row.payload === 'object' ? row.payload : {};
        const currentPayload =
          existingPayload.payload && typeof existingPayload.payload === 'object'
            ? existingPayload.payload
            : existingPayload;

        const nextPayload = {
          ...currentPayload,
          id: entityId,
          isActive: isTarget,
          isDefault: isTarget,
          updatedAt: nowIso,
        };

        const nextItem = {
          ...existingPayload,
          pk,
          sk: row.sk,
          uid: cleanUid,
          entityType: 'training_routine',
          entityId,
          entityDateKey: `training_routine#${nowIso}#${entityId}`,
          payload: nextPayload,
          createdAt: existingPayload.createdAt || currentPayload.createdAt || nowIso,
          updatedAt: nowIso,
          version: Number(existingPayload.version ?? 1) + 1,
        };

        await client.query(
          `UPDATE user_entities
           SET entity_type = 'training_routine',
               entity_date = $4,
               payload = $5::jsonb,
               updated_at = $6::timestamptz
           WHERE pk = $1 AND sk = $2 AND uid = $3`,
          [pk, row.sk, cleanUid, nowIso.slice(0, 10), JSON.stringify(nextItem), nowIso]
        );

        routines.push(nextPayload);
        if (isTarget) {
          activeRoutine = nextPayload;
        }
      }

      return { activeRoutine, routines };
    });
  }
}
