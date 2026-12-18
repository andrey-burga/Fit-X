/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Neon PostgreSQL Connection Pool & Parameterized Query Runner
 *
 * Security & Reliability:
 * - Reads `process.env.DATABASE_URL` lazily (never logs or hardcodes credentials).
 * - Enables SSL (`rejectUnauthorized: false`) automatically for remote Neon/cloud hosts.
 * - Exposes strictly parameterized `query()`, ACID `withTransaction()`, and `checkDbHealth()`.
 */

import {
  Pool,
  type PoolClient,
  type PoolConfig,
  type QueryResult,
  type QueryResultRow,
} from 'pg';

let poolInstance: Pool | null = null;
let poolConnectionKey: string | null = null;

function readDatabaseUrl(): string {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw) return '';
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

export function isDatabaseConfigured(): boolean {
  return readDatabaseUrl().length > 0;
}

export function shouldUseRemoteSsl(databaseUrl: string): boolean {
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') {
      return false;
    }
    const isLocalHost =
      host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (!isLocalHost) {
      return true;
    }
    return (
      sslMode === 'require' ||
      sslMode === 'verify-ca' ||
      sslMode === 'verify-full'
    );
  } catch {
    return true;
  }
}

export function getPool(): Pool {
  const connectionString = readDatabaseUrl();
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL_NOT_CONFIGURED: Set process.env.DATABASE_URL to connect to Neon PostgreSQL.'
    );
  }

  if (poolInstance && poolConnectionKey === connectionString) {
    return poolInstance;
  }

  if (poolInstance) {
    void poolInstance.end().catch(() => undefined);
    poolInstance = null;
  }

  const useSsl = shouldUseRemoteSsl(connectionString);
  const config: PoolConfig = {
    connectionString,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };

  const pool = new Pool(config);
  pool.on('error', (err: Error) => {
    console.error('PG_POOL_ERROR', err);
  });

  poolInstance = pool;
  poolConnectionKey = connectionString;
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const pool = getPool();
  return pool.query<T>(text, params);
}

export async function withTransaction<R>(
  fn: (client: PoolClient) => Promise<R>
): Promise<R> {
  const pool = getPool();
  const client = await pool.connect();
  const onClientError = (err: Error) => {
    console.error('PG_POOL_CLIENT_ERROR', err);
  };
  client.on('error', onClientError);
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure when connection already closed
    }
    throw err;
  } finally {
    client.off('error', onClientError);
    client.release();
  }
}

export async function checkDbHealth(): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    return false;
  }
  try {
    const res = await query<{ ok: number }>('SELECT 1 AS ok');
    return Number(res.rows[0]?.ok) === 1;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'VIGORCORE_DB_HEALTH_FAILED',
        message: err instanceof Error ? err.message : 'Database health probe failed',
      })
    );
    return false;
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const active = poolInstance;
    poolInstance = null;
    poolConnectionKey = null;
    await active.end();
  }
}
