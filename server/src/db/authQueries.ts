/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Parameterized PostgreSQL Queries for Email + Password Auth & Superadmin Bootstrap
 * Never exposes `password_hash` in hydrated `UserAccountItem` API objects.
 */

import crypto from 'node:crypto';
import { hashPasswordScrypt, verifyPasswordScrypt } from '../auth/passwordHash.js';
import {
  KeyBuilders,
  type AdminInvitationItem,
  type AuditLogItem,
  type UserAccountItem,
  type UserRole,
} from '../types/cleanSlate.js';
import { isDatabaseConfigured, query, withTransaction } from './neonPool.js';

export interface UserAuthCredentialsRecord {
  user: UserAccountItem;
  passwordHash: string | null;
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function toIsoSafe(val: unknown, fallback?: string): string {
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : val.trim();
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return fallback ?? new Date().toISOString();
}

function hydrateSafeUserAccount(row: {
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
}): UserAccountItem {
  const json = row.profile_json && typeof row.profile_json === 'object' ? { ...row.profile_json } : {};
  const uid = String(row.uid);
  const email = String(json.email ?? row.email);
  const normalized = normalizeEmail(String(json.normalizedEmail ?? email));
  return {
    ...(json as Partial<UserAccountItem>),
    pk: typeof json.pk === 'string' && json.pk ? json.pk : KeyBuilders.userPk(uid),
    uid,
    email,
    normalizedEmail: normalized,
    displayName: String(json.displayName ?? row.display_name ?? ''),
    role: (json.role ?? row.role ?? 'athlete') as UserRole,
    roleVersion: Number(json.roleVersion ?? row.role_version ?? 1),
    sessionEpoch: Number(json.sessionEpoch ?? row.session_epoch ?? 1),
    accountStatus: ((json.accountStatus ?? row.status ?? 'active') === 'suspended'
      ? 'suspended'
      : 'active') as 'active' | 'suspended',
    emailVerified: Boolean(json.emailVerified ?? row.email_verified),
    authProvider: String(json.authProvider ?? 'password'),
    directorySegment:
      (json.directorySegment as UserAccountItem['directorySegment']) ||
      KeyBuilders.directorySegment(uid),
    onboardingCompleted: Boolean(json.onboardingCompleted ?? false),
    onboardingStep: Number(json.onboardingStep ?? 1),
    createdAt: toIsoSafe(json.createdAt ?? row.created_at),
    updatedAt: toIsoSafe(json.updatedAt ?? row.updated_at),
    lastSignInAt: toIsoSafe(json.lastSignInAt ?? row.updated_at),
  };
}

export async function findUserAuthRecordByEmail(
  rawEmail: string
): Promise<UserAuthCredentialsRecord | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }
  const normalized = normalizeEmail(rawEmail);
  if (!normalized || !normalized.includes('@')) {
    return null;
  }
  const res = await query<{
    uid: string;
    email: string;
    password_hash: string | null;
    display_name: string;
    role: string;
    role_version: number;
    session_epoch: number;
    status: string;
    email_verified: boolean;
    profile_json: Record<string, any> | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT uid, email, password_hash, display_name, role, role_version, session_epoch,
            status, email_verified, profile_json, created_at, updated_at
     FROM users
     WHERE LOWER(email) = $1
     LIMIT 1`,
    [normalized]
  );
  if (res.rows.length === 0) {
    return null;
  }
  const row = res.rows[0];
  return {
    user: hydrateSafeUserAccount(row),
    passwordHash: typeof row.password_hash === 'string' ? row.password_hash : null,
  };
}

export async function findUserAuthRecordByUid(
  uid: string
): Promise<UserAuthCredentialsRecord | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }
  const cleanUid = uid.trim();
  if (!cleanUid) return null;
  const res = await query<{
    uid: string;
    email: string;
    password_hash: string | null;
    display_name: string;
    role: string;
    role_version: number;
    session_epoch: number;
    status: string;
    email_verified: boolean;
    profile_json: Record<string, any> | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT uid, email, password_hash, display_name, role, role_version, session_epoch,
            status, email_verified, profile_json, created_at, updated_at
     FROM users
     WHERE uid = $1
     LIMIT 1`,
    [cleanUid]
  );
  if (res.rows.length === 0) {
    return null;
  }
  const row = res.rows[0];
  return {
    user: hydrateSafeUserAccount(row),
    passwordHash: typeof row.password_hash === 'string' ? row.password_hash : null,
  };
}

export async function updateUserLastSignInAndPasswordIfNeeded(params: {
  uid: string;
  passwordHash?: string;
}): Promise<void> {
  if (!isDatabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  await withTransaction(async client => {
    const res = await client.query<{ profile_json: Record<string, any> | null }>(
      `SELECT profile_json FROM users WHERE uid = $1 FOR UPDATE`,
      [params.uid]
    );
    if (res.rows.length === 0) return;
    const currentJson =
      res.rows[0].profile_json && typeof res.rows[0].profile_json === 'object'
        ? { ...res.rows[0].profile_json }
        : {};
    currentJson.lastSignInAt = nowIso;
    currentJson.updatedAt = nowIso;

    if (params.passwordHash) {
      await client.query(
        `UPDATE users
         SET password_hash = $1, profile_json = $2::jsonb, updated_at = $3::timestamptz
         WHERE uid = $4`,
        [params.passwordHash, JSON.stringify(currentJson), nowIso, params.uid]
      );
    } else {
      await client.query(
        `UPDATE users
         SET profile_json = $1::jsonb, updated_at = $2::timestamptz
         WHERE uid = $3`,
        [JSON.stringify(currentJson), nowIso, params.uid]
      );
    }
  });
}

export async function registerOrActivateInvitedUserInPg(params: {
  inviteId: string;
  tokenHashExpected: string;
  passwordHash: string;
  displayName?: string;
  acceptedTermsAt?: string;
  nowMs?: number;
}): Promise<{
  user: UserAccountItem;
  assignedRole: UserRole;
  roleVersion: number;
  createdNewAccount: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const nowIso = new Date(nowMs).toISOString();
  const acceptedTermsAt = params.acceptedTermsAt ?? nowIso;

  return withTransaction(async client => {
    const invRes = await client.query<{ payload: AdminInvitationItem }>(
      `SELECT payload FROM admin_invitations WHERE invite_id = $1 FOR UPDATE`,
      [params.inviteId]
    );
    if (invRes.rows.length === 0) {
      throw Object.assign(new Error('La invitación no existe o no está disponible.'), {
        code: 'INVITATION_UNAVAILABLE',
        statusCode: 404,
      });
    }

    const invite = structuredClone(invRes.rows[0].payload);
    if (invite.status !== 'pending') {
      throw Object.assign(new Error(`La invitación no está disponible (${invite.status}).`), {
        code: 'INVITATION_UNAVAILABLE',
        statusCode: 409,
      });
    }

    if (invite.expiresAtEpochSec <= nowSec) {
      const expiredPayload: AdminInvitationItem = { ...invite, status: 'expired' };
      await client.query(
        `UPDATE admin_invitations SET status = 'expired', payload = $1::jsonb WHERE invite_id = $2`,
        [JSON.stringify(expiredPayload), params.inviteId]
      );
      throw Object.assign(new Error('La invitación ha expirado.'), {
        code: 'INVITATION_EXPIRED',
        statusCode: 409,
      });
    }

    const expectedBuf = Buffer.from(params.tokenHashExpected, 'utf8');
    const actualBuf = Buffer.from(String(invite.tokenHash || ''), 'utf8');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      throw Object.assign(new Error('Token de invitación inválido.'), {
        code: 'INVITATION_TOKEN_INVALID',
        statusCode: 403,
      });
    }

    const normalizedEmail = normalizeEmail(invite.emailNormalized);
    const existingRes = await client.query<{
      uid: string;
      email: string;
      password_hash: string | null;
      display_name: string;
      role: string;
      role_version: number;
      session_epoch: number;
      status: string;
      email_verified: boolean;
      profile_json: Record<string, any> | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT uid, email, password_hash, display_name, role, role_version, session_epoch,
              status, email_verified, profile_json, created_at, updated_at
       FROM users
       WHERE LOWER(email) = $1
       FOR UPDATE`,
      [normalizedEmail]
    );

    let finalUser: UserAccountItem;
    let assignedRole: UserRole;
    let nextRoleVersion: number;
    let createdNewAccount = false;

    if (existingRes.rows.length > 0) {
      const existingRow = existingRes.rows[0];
      const existingUser = hydrateSafeUserAccount(existingRow);
      if (existingUser.accountStatus === 'suspended') {
        throw Object.assign(new Error('La cuenta asociada está suspendida.'), {
          code: 'ACCOUNT_SUSPENDED',
          statusCode: 403,
        });
      }
      if (existingRow.password_hash) {
        throw Object.assign(
          new Error('Esta cuenta ya tiene contraseña registrada. Inicia sesión primero para canjear la invitación.'),
          {
            code: 'ACCOUNT_ALREADY_EXISTS',
            statusCode: 409,
          }
        );
      }

      assignedRole = existingUser.role === 'superadmin' ? 'superadmin' : invite.targetRole;
      nextRoleVersion = existingUser.roleVersion + 1;
      const cleanName = params.displayName?.trim() || existingUser.displayName || normalizedEmail.split('@')[0];

      const updatedProfile: UserAccountItem = {
        ...existingUser,
        displayName: cleanName,
        role: assignedRole,
        roleVersion: nextRoleVersion,
        emailVerified: true,
        accountStatus: 'active',
        authProvider: 'password',
        accepted_terms_at: acceptedTermsAt,
        updatedAt: nowIso,
        lastSignInAt: nowIso,
      };

      await client.query(
        `UPDATE users
         SET password_hash = $1,
             display_name = $2,
             role = $3,
             role_version = $4,
             status = 'active',
             email_verified = TRUE,
             profile_json = $5::jsonb,
             updated_at = $6::timestamptz
         WHERE uid = $7`,
        [
          params.passwordHash,
          cleanName,
          assignedRole,
          nextRoleVersion,
          JSON.stringify(updatedProfile),
          nowIso,
          existingUser.uid,
        ]
      );
      finalUser = updatedProfile;
    } else {
      createdNewAccount = true;
      const uid = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      assignedRole = invite.targetRole;
      nextRoleVersion = 1;
      const cleanName = params.displayName?.trim() || normalizedEmail.split('@')[0];

      finalUser = {
        pk: KeyBuilders.userPk(uid),
        uid,
        email: normalizedEmail,
        normalizedEmail,
        displayName: cleanName,
        role: assignedRole,
        roleVersion: nextRoleVersion,
        sessionEpoch: 1,
        accountStatus: 'active',
        emailVerified: true,
        authProvider: 'password',
        directorySegment: KeyBuilders.directorySegment(uid),
        onboardingCompleted: false,
        onboardingStep: 1,
        accepted_terms_at: acceptedTermsAt,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastSignInAt: nowIso,
      };

      await client.query(
        `INSERT INTO users (
           uid, email, password_hash, display_name, role, role_version, session_epoch,
           status, email_verified, profile_json, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::timestamptz, $12::timestamptz)`,
        [
          uid,
          normalizedEmail,
          params.passwordHash,
          cleanName,
          assignedRole,
          nextRoleVersion,
          1,
          'active',
          true,
          JSON.stringify(finalUser),
          nowIso,
          nowIso,
        ]
      );
    }

    const redeemedPayload: AdminInvitationItem = {
      ...invite,
      status: 'redeemed',
      redeemedBy: finalUser.uid,
      redeemedAt: nowIso,
    };
    delete redeemedPayload.lockHolderOpId;
    delete redeemedPayload.lockExpiresAtMs;

    await client.query(
      `UPDATE admin_invitations
       SET status = 'redeemed', payload = $1::jsonb
       WHERE invite_id = $2`,
      [JSON.stringify(redeemedPayload), params.inviteId]
    );

    const eventId = `aud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
    const auditItem: AuditLogItem = {
      pk: KeyBuilders.auditPk(nowIso),
      sk: KeyBuilders.auditSk(nowMs, eventId),
      auditPeriodBucket: KeyBuilders.auditPeriodBucket(nowIso),
      globalChronologyKey: `${nowIso}#${eventId}`,
      eventId,
      action: 'invitation_redeemed',
      actorUid: finalUser.uid,
      actorRole: assignedRole,
      actorEmail: finalUser.email,
      targetUid: finalUser.uid,
      targetEmail: finalUser.email,
      timestamp: nowIso,
      changes: {
        after: {
          role: assignedRole,
          inviteId: params.inviteId,
          createdNewAccount,
        },
      },
    };

    await client.query(
      `INSERT INTO audit_logs (
         event_id, month_key, actor_uid, target_uid, action, payload, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
      [
        eventId,
        nowIso.slice(0, 7),
        finalUser.uid,
        finalUser.uid,
        'invitation_redeemed',
        JSON.stringify(auditItem),
        nowIso,
      ]
    );

    return {
      user: finalUser,
      assignedRole,
      roleVersion: nextRoleVersion,
      createdNewAccount,
    };
  });
}

export async function seedInitialSuperadminIfEmpty(): Promise<{
  seeded: boolean;
  email?: string;
}> {
  if (!isDatabaseConfigured()) {
    return { seeded: false };
  }
  const rawEmail = (process.env.VIGOR_INITIAL_ADMIN_EMAIL || '').trim().toLowerCase();
  const rawPassword = process.env.VIGOR_INITIAL_ADMIN_PASSWORD || '';
  if (!rawEmail || !rawEmail.includes('@') || !rawPassword) {
    return { seeded: false };
  }

  const passwordHash = hashPasswordScrypt(rawPassword);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withTransaction(async client => {
    const existingSuperadmins = await client.query<{ uid: string }>(
      `SELECT uid FROM users WHERE role = 'superadmin' LIMIT 1 FOR UPDATE`
    );
    if (existingSuperadmins.rows.length > 0) {
      return { seeded: false };
    }

    const existingEmail = await client.query<{
      uid: string;
      profile_json: Record<string, any> | null;
      role_version: number;
      session_epoch: number;
      created_at: Date;
    }>(
      `SELECT uid, profile_json, role_version, session_epoch, created_at
       FROM users
       WHERE LOWER(email) = $1
       LIMIT 1
       FOR UPDATE`,
      [rawEmail]
    );

    let adminUid: string;
    if (existingEmail.rows.length > 0) {
      const row = existingEmail.rows[0];
      adminUid = row.uid;
      const prevJson = row.profile_json && typeof row.profile_json === 'object' ? row.profile_json : {};
      const updatedProfile: UserAccountItem = {
        ...(prevJson as Partial<UserAccountItem>),
        pk: KeyBuilders.userPk(adminUid),
        uid: adminUid,
        email: rawEmail,
        normalizedEmail: rawEmail,
        displayName: String(prevJson.displayName || 'Superadmin VigorCore'),
        role: 'superadmin',
        roleVersion: Number(row.role_version || 1) + 1,
        sessionEpoch: Number(row.session_epoch || 1),
        accountStatus: 'active',
        emailVerified: true,
        authProvider: 'password',
        directorySegment:
          (prevJson.directorySegment as UserAccountItem['directorySegment']) ||
          KeyBuilders.directorySegment(adminUid),
        onboardingCompleted: true,
        onboardingStep: 6,
        createdAt: toIsoSafe(prevJson.createdAt ?? row.created_at, nowIso),
        updatedAt: nowIso,
        lastSignInAt: nowIso,
      };
      await client.query(
        `UPDATE users
         SET password_hash = $1,
             role = 'superadmin',
             role_version = $2,
             status = 'active',
             email_verified = TRUE,
             profile_json = $3::jsonb,
             updated_at = $4::timestamptz
         WHERE uid = $5`,
        [passwordHash, updatedProfile.roleVersion, JSON.stringify(updatedProfile), nowIso, adminUid]
      );
    } else {
      adminUid = `usr_admin_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const adminProfile: UserAccountItem = {
        pk: KeyBuilders.userPk(adminUid),
        uid: adminUid,
        email: rawEmail,
        normalizedEmail: rawEmail,
        displayName: 'Superadmin VigorCore',
        role: 'superadmin',
        roleVersion: 1,
        sessionEpoch: 1,
        accountStatus: 'active',
        emailVerified: true,
        authProvider: 'password',
        directorySegment: KeyBuilders.directorySegment(adminUid),
        onboardingCompleted: true,
        onboardingStep: 6,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastSignInAt: nowIso,
      };
      await client.query(
        `INSERT INTO users (
           uid, email, password_hash, display_name, role, role_version, session_epoch,
           status, email_verified, profile_json, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'superadmin', 1, 1, 'active', TRUE, $5::jsonb, $6::timestamptz, $7::timestamptz)`,
        [adminUid, rawEmail, passwordHash, adminProfile.displayName, JSON.stringify(adminProfile), nowIso, nowIso]
      );
    }

    const countRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM users WHERE role = 'superadmin' AND status = 'active'`
    );
    const activeSuperadminCount = countRes.rows[0]?.cnt ?? 1;
    await client.query(
      `INSERT INTO system_control (ctrl_key, payload, expires_at, updated_at)
       VALUES ($1, $2::jsonb, NULL, $3::timestamptz)
       ON CONFLICT (ctrl_key) DO UPDATE SET
         payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at`,
      [
        KeyBuilders.superadminCountPk(),
        JSON.stringify({
          pk: KeyBuilders.superadminCountPk(),
          activeSuperadminCount,
          version: 1,
          updatedAt: nowIso,
        }),
        nowIso,
      ]
    );

    const eventId = `aud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
    const auditItem: AuditLogItem = {
      pk: KeyBuilders.auditPk(nowIso),
      sk: KeyBuilders.auditSk(nowMs, eventId),
      auditPeriodBucket: KeyBuilders.auditPeriodBucket(nowIso),
      globalChronologyKey: `${nowIso}#${eventId}`,
      eventId,
      action: 'admin_bootstrap_superadmin',
      actorUid: 'system',
      actorRole: 'system',
      actorEmail: rawEmail,
      targetUid: adminUid,
      targetEmail: rawEmail,
      timestamp: nowIso,
      reason: 'Bootstrap automático de Superadmin inicial en arranque de Neon PostgreSQL',
    };
    await client.query(
      `INSERT INTO audit_logs (
         event_id, month_key, actor_uid, target_uid, action, payload, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
      [
        eventId,
        nowIso.slice(0, 7),
        'system',
        adminUid,
        'admin_bootstrap_superadmin',
        JSON.stringify(auditItem),
        nowIso,
      ]
    );

    console.log(
      JSON.stringify({
        event: 'VIGORCORE_SUPERADMIN_BOOTSTRAPPED',
        email: rawEmail,
        uid: adminUid,
      })
    );
    return { seeded: true, email: rawEmail };
  });
}

export async function changeUserPasswordInPg(params: {
  uid: string;
  currentPassword: string;
  newPassword: string;
}): Promise<UserAccountItem> {
  if (!isDatabaseConfigured()) {
    throw Object.assign(new Error('Base de datos no configurada para cambio de contraseña.'), {
      code: 'DATABASE_UNAVAILABLE',
      statusCode: 503,
    });
  }

  const cleanUid = params.uid.trim();
  if (!cleanUid) {
    throw Object.assign(new Error('Usuario inválido.'), {
      code: 'INVALID_USER',
      statusCode: 400,
    });
  }
  if (typeof params.currentPassword !== 'string' || params.currentPassword.length === 0) {
    throw Object.assign(new Error('Debes ingresar tu contraseña actual.'), {
      code: 'CURRENT_PASSWORD_REQUIRED',
      statusCode: 400,
    });
  }
  if (
    typeof params.newPassword !== 'string' ||
    params.newPassword.length < 8 ||
    params.newPassword.length > 256
  ) {
    throw Object.assign(new Error('La nueva contraseña debe tener entre 8 y 256 caracteres.'), {
      code: 'INVALID_PASSWORD_POLICY',
      statusCode: 400,
    });
  }
  if (params.newPassword === params.currentPassword) {
    throw Object.assign(new Error('La nueva contraseña debe ser diferente a la contraseña actual.'), {
      code: 'SAME_PASSWORD_REJECTED',
      statusCode: 400,
    });
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withTransaction(async client => {
    const res = await client.query<{
      uid: string;
      email: string;
      password_hash: string | null;
      display_name: string;
      role: string;
      role_version: number;
      session_epoch: number;
      status: string;
      email_verified: boolean;
      profile_json: Record<string, any> | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT uid, email, password_hash, display_name, role, role_version, session_epoch,
              status, email_verified, profile_json, created_at, updated_at
       FROM users
       WHERE uid = $1
       LIMIT 1
       FOR UPDATE`,
      [cleanUid]
    );

    if (res.rows.length === 0) {
      throw Object.assign(new Error('Cuenta de usuario no encontrada.'), {
        code: 'USER_NOT_FOUND',
        statusCode: 404,
      });
    }

    const row = res.rows[0];
    if (String(row.status || 'active') !== 'active') {
      throw Object.assign(new Error('La cuenta está suspendida.'), {
        code: 'ACCOUNT_SUSPENDED',
        statusCode: 403,
      });
    }

    if (typeof row.password_hash !== 'string' || !row.password_hash) {
      throw Object.assign(
        new Error('Esta cuenta usa autenticación externa y no tiene contraseña local configurable.'),
        {
          code: 'PASSWORD_AUTH_NOT_CONFIGURED',
          statusCode: 400,
        }
      );
    }

    const currentValid = verifyPasswordScrypt(params.currentPassword, row.password_hash);
    if (!currentValid) {
      throw Object.assign(new Error('La contraseña actual es incorrecta.'), {
        code: 'INVALID_CURRENT_PASSWORD',
        statusCode: 401,
      });
    }

    const newHash = hashPasswordScrypt(params.newPassword);
    const nextEpoch = Number(row.session_epoch || 1) + 1;
    const prevJson = row.profile_json && typeof row.profile_json === 'object' ? { ...row.profile_json } : {};
    const nextProfileJson: Record<string, any> = {
      ...prevJson,
      sessionEpoch: nextEpoch,
      updatedAt: nowIso,
    };

    await client.query(
      `UPDATE users
       SET password_hash = $1,
           session_epoch = $2,
           profile_json = $3::jsonb,
           updated_at = $4::timestamptz
       WHERE uid = $5`,
      [newHash, nextEpoch, JSON.stringify(nextProfileJson), nowIso, cleanUid]
    );

    const eventId = `aud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
    const safeUser = hydrateSafeUserAccount({
      ...row,
      session_epoch: nextEpoch,
      profile_json: nextProfileJson,
      updated_at: nowIso,
    });
    const auditItem: AuditLogItem = {
      pk: KeyBuilders.auditPk(nowIso),
      sk: KeyBuilders.auditSk(nowMs, eventId),
      auditPeriodBucket: KeyBuilders.auditPeriodBucket(nowIso),
      globalChronologyKey: `${nowIso}#${eventId}`,
      eventId,
      action: 'password_changed',
      actorUid: safeUser.uid,
      actorRole: safeUser.role,
      actorEmail: safeUser.email,
      targetUid: safeUser.uid,
      targetEmail: safeUser.email,
      timestamp: nowIso,
      reason: 'Cambio voluntario de contraseña desde Perfil del Atleta',
    };

    await client.query(
      `INSERT INTO audit_logs (
         event_id, month_key, actor_uid, target_uid, action, payload, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
      [
        eventId,
        nowIso.slice(0, 7),
        safeUser.uid,
        safeUser.uid,
        'password_changed',
        JSON.stringify(auditItem),
        nowIso,
      ]
    );

    return safeUser;
  });
}
