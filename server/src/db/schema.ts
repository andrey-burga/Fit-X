/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Idempotent Neon PostgreSQL Schema & Auto-Migration
 */

import { isDatabaseConfigured, withTransaction } from './neonPool.js';
import { seedInitialSuperadminIfEmpty } from './authQueries.js';
import { seedGlobalFoodsIfEmpty } from './foodCatalogQueries.js';
import { seedGlobalExercisesIfEmpty } from './exerciseCatalogQueries.js';

const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'athlete',
    role_version INTEGER NOT NULL DEFAULT 1,
    session_epoch INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active',
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    profile_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_users_role_status
    ON users (role, status);`,

  `CREATE INDEX IF NOT EXISTS idx_users_directory_segment
    ON users ((profile_json->>'directorySegment'), created_at DESC);`,

  `CREATE TABLE IF NOT EXISTS user_entities (
    pk TEXT NOT NULL,
    sk TEXT NOT NULL,
    uid TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_date TEXT NOT NULL DEFAULT '',
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (pk, sk)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_user_entities_uid_type_date
    ON user_entities (uid, entity_type, entity_date);`,

  `CREATE INDEX IF NOT EXISTS idx_user_entities_pk_entity_date_key
    ON user_entities (pk, (payload->>'entityDateKey'));`,

  `CREATE TABLE IF NOT EXISTS admin_invitations (
    invite_id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_admin_invitations_email_status
    ON admin_invitations (email, status);`,

  `CREATE INDEX IF NOT EXISTS idx_admin_invitations_expires_at
    ON admin_invitations (expires_at);`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    event_id TEXT PRIMARY KEY,
    month_key TEXT NOT NULL,
    actor_uid TEXT NOT NULL,
    target_uid TEXT NOT NULL,
    action TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_month_sk
    ON audit_logs (month_key, (payload->>'sk'));`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_ts
    ON audit_logs (actor_uid, (payload->>'timestamp'));`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_target_ts
    ON audit_logs (target_uid, (payload->>'timestamp'));`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_period_chrono
    ON audit_logs ((payload->>'auditPeriodBucket'), (payload->>'globalChronologyKey'));`,

  `CREATE TABLE IF NOT EXISTS system_control (
    ctrl_key TEXT PRIMARY KEY,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    expires_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_system_control_expires_at
    ON system_control (expires_at);`,

  `CREATE TABLE IF NOT EXISTS global_foods (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    calories_per_100g DOUBLE PRECISION NOT NULL,
    protein_per_100g DOUBLE PRECISION NOT NULL,
    carbs_per_100g DOUBLE PRECISION NOT NULL,
    fats_per_100g DOUBLE PRECISION NOT NULL,
    source_label TEXT NOT NULL DEFAULT 'Base Verificada',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_global_foods_category
    ON global_foods (category);`,

  `CREATE INDEX IF NOT EXISTS idx_global_foods_name_lower
    ON global_foods (LOWER(name));`,

  `CREATE TABLE IF NOT EXISTS global_exercises (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    muscle_subgroup TEXT NOT NULL,
    equipment TEXT NOT NULL DEFAULT 'Barra',
    tracking_mode TEXT NOT NULL DEFAULT 'weight_reps',
    default_rest_seconds INTEGER NOT NULL DEFAULT 90,
    technical_notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE INDEX IF NOT EXISTS idx_global_exercises_subgroup
    ON global_exercises (muscle_subgroup);`,

  `CREATE INDEX IF NOT EXISTS idx_global_exercises_name_lower
    ON global_exercises (LOWER(name));`,

  `CREATE TABLE IF NOT EXISTS ai_analysis_cache (
    uid TEXT NOT NULL,
    analysis_type TEXT NOT NULL,
    data_fingerprint TEXT NOT NULL,
    payload_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (uid, analysis_type)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ai_analysis_cache_created_at
    ON ai_analysis_cache (created_at DESC);`,

  `CREATE TABLE IF NOT EXISTS nutritionist_clients (
    id UUID PRIMARY KEY,
    nutritionist_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
    coach_note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (nutritionist_id, client_id)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_nutritionist_clients_nutri_status
    ON nutritionist_clients (nutritionist_id, status);`,

  `CREATE INDEX IF NOT EXISTS idx_nutritionist_clients_client_status
    ON nutritionist_clients (client_id, status);`,
];

let pendingMigration: Promise<{ initialized: boolean; skipped: boolean }> | null = null;
let migrationCompleted = false;

export async function ensureDatabaseSchema(): Promise<{
  initialized: boolean;
  skipped: boolean;
}> {
  if (!isDatabaseConfigured()) {
    return { initialized: false, skipped: true };
  }
  if (migrationCompleted) {
    return { initialized: true, skipped: false };
  }
  if (!pendingMigration) {
    pendingMigration = (async () => {
      await withTransaction(async client => {
        for (const ddl of SCHEMA_STATEMENTS) {
          await client.query(ddl);
        }
      });
      await seedInitialSuperadminIfEmpty();
      await seedGlobalFoodsIfEmpty();
      await seedGlobalExercisesIfEmpty();
      migrationCompleted = true;
      console.log(
        JSON.stringify({
          event: 'VIGORCORE_NEON_SCHEMA_READY',
          tables: [
            'users',
            'user_entities',
            'admin_invitations',
            'audit_logs',
            'system_control',
            'global_foods',
            'global_exercises',
            'ai_analysis_cache',
            'nutritionist_clients',
          ],
        })
      );
      return { initialized: true, skipped: false };
    })().catch(err => {
      pendingMigration = null;
      throw err;
    });
  }
  return pendingMigration;
}

export function resetSchemaMigrationStateForTests(): void {
  pendingMigration = null;
  migrationCompleted = false;
}
