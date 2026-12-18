/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Phase 4.2.3 — Clean-Slate HTTP Auth & Session Lifecycle Adapter
 *
 * Implements the Modelo B Refinado client boundary:
 * - Pre-session exchange (`/bootstrap-profile`, `/exchange`) uses `preSessionExchange: true`
 *   (`X-Vigor-Requested-With` CORS preflight under strict allowlisted Origin + `credentials: 'include'`)
 *   and captures the server-issued HMAC-bound `csrfToken` into memory (`ServerCsrfTokenProvider`).
 * - Post-session mutations (`/refresh`, `/logout`, `/revoke`) automatically send the server-issued
 *   `X-Vigor-CSRF` bound to `(sid, sub, ep)` and rotate/clear it in memory only.
 */

import { CleanSlateRepositoryError } from '../contracts/repositories';
import {
  CatalystHttpTransport,
  type HttpTransportConfig,
  type ServerCsrfTokenProvider,
} from './httpTransport';

export interface HttpAuthSessionResult {
  uid: string;
  userId: string;
  user: Record<string, unknown>;
  actor: Record<string, unknown>;
  sid: string;
  expiresAt?: string;
  expiresAtEpochSec: number;
  absoluteExpiresAtEpochSec: number;
  csrfToken: string;
}

export interface HttpAuthMeResult {
  uid: string;
  userId: string;
  user: Record<string, unknown>;
  actor: Record<string, unknown>;
  csrfToken?: string;
}

function asObjectRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function pickNonEmptyString(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

export function extractSessionUid(payload: unknown): string {
  const root = asObjectRecord(payload);
  if (!root) return '';
  const data = asObjectRecord(root.data);
  const user = asObjectRecord(root.user);
  const actor = asObjectRecord(root.actor);
  const dataUser = asObjectRecord(data?.user);
  const dataActor = asObjectRecord(data?.actor);

  return pickNonEmptyString(
    root.uid,
    root.userId,
    root.catalystUserId,
    root.user_id,
    user?.uid,
    user?.userId,
    user?.catalystUserId,
    user?.user_id,
    actor?.uid,
    actor?.userId,
    actor?.catalystUserId,
    actor?.user_id,
    data?.uid,
    data?.userId,
    data?.catalystUserId,
    data?.user_id,
    dataUser?.uid,
    dataUser?.userId,
    dataUser?.catalystUserId,
    dataUser?.user_id,
    dataActor?.uid,
    dataActor?.userId,
    dataActor?.catalystUserId,
    dataActor?.user_id
  );
}

function normalizeAuthPayload(rawData: unknown): {
  uid: string;
  userId: string;
  actor: Record<string, unknown> | null;
  user: Record<string, unknown> | null;
  sid: string;
  expiresAt?: string;
  expiresAtEpochSec: number;
  absoluteExpiresAtEpochSec: number;
  csrfToken?: string;
  root: Record<string, unknown>;
} {
  const top = asObjectRecord(rawData) ?? {};
  const nestedData = asObjectRecord(top.data);
  const root = nestedData && !top.actor && !top.user && !top.uid && !top.userId ? nestedData : top;

  const uid = extractSessionUid(top);
  const rawActor = asObjectRecord(root.actor);
  const rawUser = asObjectRecord(root.user);
  const candidateIdentity = rawUser ?? rawActor ?? (uid ? root : undefined);

  const normalizedIdentity: Record<string, unknown> | null = candidateIdentity
    ? {
        ...candidateIdentity,
        ...(uid ? { uid, userId: uid } : {}),
      }
    : null;

  const sid = pickNonEmptyString(
    root.sid,
    top.sid,
    normalizedIdentity?.sessionId,
    rawActor?.sessionId,
    rawUser?.sessionId
  );

  const csrfToken = pickNonEmptyString(root.csrfToken, top.csrfToken) || undefined;

  return {
    uid,
    userId: uid,
    actor: normalizedIdentity,
    user: normalizedIdentity,
    sid,
    expiresAt: typeof root.expiresAt === 'string' ? root.expiresAt : undefined,
    expiresAtEpochSec: Number(root.expiresAtEpochSec ?? 0),
    absoluteExpiresAtEpochSec: Number(root.absoluteExpiresAtEpochSec ?? 0),
    csrfToken,
    root,
  };
}

export class CatalystHttpAuthRepository {
  private readonly transport: CatalystHttpTransport;
  private readonly csrfStore?: ServerCsrfTokenProvider;

  constructor(
    configOrTransport: HttpTransportConfig | CatalystHttpTransport,
    csrfStore?: ServerCsrfTokenProvider
  ) {
    this.transport =
      configOrTransport instanceof CatalystHttpTransport
        ? configOrTransport
        : new CatalystHttpTransport(configOrTransport);
    this.csrfStore = csrfStore;
  }

  private captureCsrf(headers: Headers, data: { csrfToken?: unknown } | null): string {
    const fromHeader = headers.get('x-vigor-csrf-token')?.trim();
    const fromBody = typeof data?.csrfToken === 'string' ? data.csrfToken.trim() : '';
    const token = fromHeader || fromBody;
    if (!token) {
      throw new CleanSlateRepositoryError(
        'MISSING_SERVER_CSRF_TOKEN',
        'El servidor no emitió un token CSRF válido al establecer la sesión.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    this.csrfStore?.setToken(token);
    return token;
  }

  async login(
    email: string,
    password: string,
    options?: {
      onColdStartRetry?: (info: { attempt: number; maxRetries: number; delayMs: number }) => void;
    }
  ): Promise<HttpAuthSessionResult> {
    const normalizedEmail = email.trim();
    if (!normalizedEmail || !password) {
      throw new CleanSlateRepositoryError(
        'INVALID_CREDENTIALS',
        'Ingresa tu correo electrónico y contraseña.',
        400,
        { origin: 'client_synthetic' }
      );
    }

    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/login',
      preSessionExchange: true,
      body: { email: normalizedEmail, password },
      onRetry: info => {
        options?.onColdStartRetry?.({
          attempt: info.attempt,
          maxRetries: info.maxRetries,
          delayMs: info.delayMs,
        });
      },
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/login no devolvió identidad de usuario ni sid.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
    };
  }

  async registerWithInvite(input: {
    inviteId: string;
    token: string;
    password: string;
    displayName?: string;
    acceptedTerms: boolean;
  }): Promise<
    HttpAuthSessionResult & {
      assignedRole: string;
      roleVersion: number;
      createdNewAccount: boolean;
    }
  > {
    const safeInviteId = input.inviteId.trim();
    const safeToken = input.token.trim();
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(safeInviteId) || safeInviteId === '.' || safeInviteId.includes('..')) {
      throw new CleanSlateRepositoryError(
        'INVALID_PATH_PARAMETER',
        'El identificador de invitación tiene formato inválido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (!safeToken) {
      throw new CleanSlateRepositoryError(
        'INVALID_INVITATION_TOKEN',
        'El token de invitación es requerido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (!input.password || input.password.length < 8) {
      throw new CleanSlateRepositoryError(
        'WEAK_PASSWORD',
        'La contraseña debe tener al menos 8 caracteres.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (input.acceptedTerms !== true) {
      throw new CleanSlateRepositoryError(
        'TERMS_NOT_ACCEPTED',
        'Debes aceptar los Términos y Condiciones y la Política de Privacidad (Habeas Data).',
        400,
        { origin: 'client_synthetic' }
      );
    }

    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/register-invite',
      preSessionExchange: true,
      body: {
        inviteId: safeInviteId,
        token: safeToken,
        password: input.password,
        acceptedTerms: true,
        ...(input.displayName?.trim() ? { displayName: input.displayName.trim() } : {}),
      },
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/register-invite no devolvió identidad de usuario ni sid.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
      assignedRole: String(normalized.root.assignedRole || normalized.actor.role || 'athlete'),
      roleVersion: Number(normalized.root.roleVersion ?? normalized.actor.roleVersion ?? 1),
      createdNewAccount: Boolean(normalized.root.createdNewAccount),
    };
  }

  async bootstrapProfile(
    displayName?: string,
    options?: { headers?: Record<string, string>; email?: string; password?: string }
  ): Promise<HttpAuthSessionResult> {
    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/session/bootstrap-profile',
      preSessionExchange: true,
      headers: options?.headers,
      body: {
        ...(displayName ? { displayName } : {}),
        ...(options?.email ? { email: options.email } : {}),
        ...(options?.password ? { password: options.password } : {}),
      },
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/session/bootstrap-profile no devolvió identidad de usuario ni sid.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
    };
  }

  async exchangeSession(
    options?: { headers?: Record<string, string>; email?: string; password?: string }
  ): Promise<HttpAuthSessionResult> {
    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/session/exchange',
      preSessionExchange: true,
      headers: options?.headers,
      body:
        options?.email && options?.password
          ? { email: options.email, password: options.password }
          : {},
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/session/exchange no devolvió identidad de usuario ni sid.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
    };
  }

  async refreshSession(): Promise<HttpAuthSessionResult> {
    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/session/refresh',
      body: {},
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/session/refresh no devolvió sesión rotada.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
    };
  }

  async getMe(): Promise<HttpAuthMeResult> {
    const res = await this.transport.request<Record<string, unknown>>({
      method: 'GET',
      path: '/api/v1/auth/me',
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid) {
      throw new CleanSlateRepositoryError(
        'INVALID_AUTH_ME_RESPONSE',
        'GET /api/v1/auth/me no devolvió identidad de usuario.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const headerToken = res.headers.get('x-vigor-csrf-token')?.trim();
    const bodyToken = normalized.csrfToken || '';
    const csrfToken = headerToken || bodyToken || undefined;
    if (csrfToken) {
      this.csrfStore?.setToken(csrfToken);
    }
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      csrfToken,
    };
  }

  async logout(): Promise<{ loggedOut: boolean; revokedSid: string }> {
    const res = await this.transport.request<{
      loggedOut?: boolean;
      revokedSid?: string;
    }>({
      method: 'POST',
      path: '/api/v1/auth/session/logout',
      body: {},
    });
    this.csrfStore?.clear();
    return {
      loggedOut: Boolean(res.data?.loggedOut),
      revokedSid: String(res.data?.revokedSid ?? ''),
    };
  }

  async revokeSession(input: {
    scope?: 'individual' | 'all';
    sid?: string;
    targetUid?: string;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/session/revoke',
      body: input,
    });
    if (input.scope === 'all' && !input.targetUid) {
      this.csrfStore?.clear();
    }
    return (res.data ?? {}) as Record<string, unknown>;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<HttpAuthSessionResult> {
    if (!currentPassword) {
      throw new CleanSlateRepositoryError(
        'INVALID_PASSWORD',
        'Ingresa tu contraseña actual.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (!newPassword || newPassword.length < 8 || newPassword.length > 256) {
      throw new CleanSlateRepositoryError(
        'WEAK_PASSWORD',
        'La nueva contraseña debe tener entre 8 y 256 caracteres.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (currentPassword === newPassword) {
      throw new CleanSlateRepositoryError(
        'PASSWORD_UNCHANGED',
        'La nueva contraseña debe ser diferente a la contraseña actual.',
        400,
        { origin: 'client_synthetic' }
      );
    }

    const res = await this.transport.request<Record<string, unknown>>({
      method: 'POST',
      path: '/api/v1/auth/change-password',
      body: { currentPassword, newPassword },
    });

    const normalized = normalizeAuthPayload(res.data);
    if (!normalized.actor || !normalized.uid || !normalized.sid) {
      throw new CleanSlateRepositoryError(
        'INVALID_SESSION_RESPONSE',
        'POST /api/v1/auth/change-password no devolvió la sesión renovada.',
        502,
        { origin: 'client_synthetic' }
      );
    }

    const csrfToken = this.captureCsrf(res.headers, normalized);
    return {
      uid: normalized.uid,
      userId: normalized.userId,
      user: normalized.user!,
      actor: normalized.actor,
      sid: normalized.sid,
      expiresAt: normalized.expiresAt,
      expiresAtEpochSec: normalized.expiresAtEpochSec,
      absoluteExpiresAtEpochSec: normalized.absoluteExpiresAtEpochSec,
      csrfToken,
    };
  }

  async redeemInvitation(
    inviteId: string,
    token: string
  ): Promise<{ assignedRole: string; roleVersion: number }> {
    const safeInviteId = inviteId.trim();
    const safeToken = token.trim();
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(safeInviteId) || safeInviteId === '.' || safeInviteId.includes('..')) {
      throw new CleanSlateRepositoryError(
        'INVALID_PATH_PARAMETER',
        'El identificador de invitación tiene formato inválido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    if (!safeToken) {
      throw new CleanSlateRepositoryError(
        'INVALID_INVITATION_TOKEN',
        'El token de invitación es requerido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    const res = await this.transport.request<{ assignedRole?: string; roleVersion?: number }>({
      method: 'POST',
      path: '/api/v1/invitations/redeem',
      body: { inviteId: safeInviteId, token: safeToken },
    });
    if (!res.data?.assignedRole || typeof res.data.roleVersion !== 'number') {
      throw new CleanSlateRepositoryError(
        'INVALID_REDEEM_RESPONSE',
        'POST /api/v1/invitations/redeem no devolvió assignedRole ni roleVersion.',
        502,
        { origin: 'client_synthetic' }
      );
    }
    return {
      assignedRole: res.data.assignedRole,
      roleVersion: res.data.roleVersion,
    };
  }
}
