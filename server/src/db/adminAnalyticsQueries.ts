/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Parameterized Neon PostgreSQL Queries for Admin Command Center
 * Aggregates global platform telemetry and per-user entity activity safely.
 */

import { isDatabaseConfigured, query } from './neonPool.js';

export interface AdminPlatformOverviewStats {
  totalUsers: number;
  activeUsers: number;
  activeUsers7d: number;
  suspendedUsers: number;
  superadmins: number;
  admins: number;
  pendingInvitations: number;
  pendingVerificationUsers: number;
  recentSignups30d: number;
  totalWorkouts: number;
  totalCardioSessions: number;
  totalDailyLogs: number;
  totalMealLogs: number;
  totalNutritionLogs: number;
}

export interface AdminUserEntityCounts {
  routines: number;
  executedWorkouts: number;
  cardioSessions: number;
  dailyLogs: number;
  mealLogs: number;
  recipes: number;
  biometricLogs: number;
}

export function createEmptyUserEntityCounts(): AdminUserEntityCounts {
  return {
    routines: 0,
    executedWorkouts: 0,
    cardioSessions: 0,
    dailyLogs: 0,
    mealLogs: 0,
    recipes: 0,
    biometricLogs: 0,
  };
}

export async function getAdminPlatformOverviewFromPg(
  nowMs = Date.now()
): Promise<AdminPlatformOverviewStats | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const cutoff7dIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
  const cutoff30dIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [usersRes, invitesRes, entitiesRes] = await Promise.all([
    query<{
      total_users: string | number;
      active_users: string | number;
      active_users_7d: string | number;
      suspended_users: string | number;
      superadmins: string | number;
      admins: string | number;
      pending_verification_users: string | number;
      recent_signups_30d: string | number;
    }>(
      `SELECT
         COUNT(*)::int AS total_users,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active_users,
         COUNT(*) FILTER (
           WHERE status = 'active'
             AND COALESCE(
               NULLIF(profile_json->>'lastSignInAt', ''),
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
             ) >= $1
         )::int AS active_users_7d,
         COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_users,
         COUNT(*) FILTER (WHERE role = 'superadmin')::int AS superadmins,
         COUNT(*) FILTER (WHERE role = 'admin')::int AS admins,
         COUNT(*) FILTER (WHERE email_verified = FALSE)::int AS pending_verification_users,
         COUNT(*) FILTER (
           WHERE COALESCE(
             NULLIF(profile_json->>'createdAt', ''),
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
           ) >= $2
         )::int AS recent_signups_30d
       FROM users`,
      [cutoff7dIso, cutoff30dIso]
    ),
    query<{ pending_invitations: string | number }>(
      `SELECT COUNT(*)::int AS pending_invitations
       FROM admin_invitations
       WHERE status = 'pending'
         AND (expires_at IS NULL OR expires_at > NOW())`
    ),
    query<{
      total_workouts: string | number;
      total_cardio_sessions: string | number;
      total_daily_logs: string | number;
      total_meal_logs: string | number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE entity_type = 'EXECUTED_WORKOUT')::int AS total_workouts,
         COUNT(*) FILTER (WHERE entity_type = 'CARDIO_SESSION')::int AS total_cardio_sessions,
         COUNT(*) FILTER (WHERE entity_type = 'DAILY_LOG')::int AS total_daily_logs,
         COUNT(*) FILTER (WHERE entity_type = 'MEAL_LOG')::int AS total_meal_logs
       FROM user_entities`
    ),
  ]);

  const uRow = usersRes.rows[0];
  const iRow = invitesRes.rows[0];
  const eRow = entitiesRes.rows[0];

  const totalDailyLogs = Number(eRow?.total_daily_logs ?? 0);
  const totalMealLogs = Number(eRow?.total_meal_logs ?? 0);

  return {
    totalUsers: Number(uRow?.total_users ?? 0),
    activeUsers: Number(uRow?.active_users ?? 0),
    activeUsers7d: Number(uRow?.active_users_7d ?? 0),
    suspendedUsers: Number(uRow?.suspended_users ?? 0),
    superadmins: Number(uRow?.superadmins ?? 0),
    admins: Number(uRow?.admins ?? 0),
    pendingInvitations: Number(iRow?.pending_invitations ?? 0),
    pendingVerificationUsers: Number(uRow?.pending_verification_users ?? 0),
    recentSignups30d: Number(uRow?.recent_signups_30d ?? 0),
    totalWorkouts: Number(eRow?.total_workouts ?? 0),
    totalCardioSessions: Number(eRow?.total_cardio_sessions ?? 0),
    totalDailyLogs,
    totalMealLogs,
    totalNutritionLogs: totalDailyLogs > 0 ? totalDailyLogs : totalMealLogs,
  };
}

export async function getUserEntityCountsFromPg(
  uid: string
): Promise<AdminUserEntityCounts | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }
  const cleanUid = uid.trim();
  if (!cleanUid) {
    return createEmptyUserEntityCounts();
  }

  const res = await query<{ entity_type: string; total: string | number }>(
    `SELECT entity_type, COUNT(*)::int AS total
     FROM user_entities
     WHERE uid = $1
     GROUP BY entity_type`,
    [cleanUid]
  );

  const counts = createEmptyUserEntityCounts();
  for (const row of res.rows) {
    const total = Number(row.total ?? 0);
    switch (row.entity_type) {
      case 'training_routine':
      case 'WORKOUT_ROUTINE':
        counts.routines += total;
        break;
      case 'EXECUTED_WORKOUT':
        counts.executedWorkouts += total;
        break;
      case 'CARDIO_SESSION':
        counts.cardioSessions += total;
        break;
      case 'DAILY_LOG':
        counts.dailyLogs += total;
        break;
      case 'MEAL_LOG':
        counts.mealLogs += total;
        break;
      case 'RECIPE':
        counts.recipes += total;
        break;
      case 'biometric_log':
        counts.biometricLogs += total;
        break;
      default:
        break;
    }
  }
  return counts;
}
