/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Catalyst HTTP Client & Auth Bridge Singleton
 * Connects the main frontend (`src/`) directly to the verified Phase 5.7 / 5.8
 * Zoho Catalyst HTTP adapters in `poc/catalyst-clean-slate/src/frontend/`.
 */

export * from '../api/adapters/index.ts';
export * from '../api/contracts/repositories.ts';
export * from '../api/routing/authRouting.ts';

import {
  CatalystHostedAuthBridge,
  CatalystHttpAdminRepository,
  CatalystHttpAthleteRepository,
  CatalystHttpAuthRepository,
  CatalystHttpTransport,
  ServerCsrfTokenProvider,
  createBrowserCatalystWebAuthSdk,
} from '../api/adapters/index.ts';

export const DEFAULT_REMOTE_VIGOR_API_URL = '/api/v1';

/**
 * Resolves the API base origin (without trailing `/api/v1`) required by
 * `CatalystHttpTransport` (all transport paths begin with `/api/v1/*`).
 * - Uses `VITE_VIGOR_API_BASE_URL` when explicitly defined.
 * - Defaults to same-origin `/api/v1` so both Vite dev proxy and Vercel rewrites
 *   keep session cookies first-party / same-origin.
 */
export function resolveCatalystApiBaseUrl(): string {
  const configuredEnv = (import.meta.env.VITE_VIGOR_API_BASE_URL || '').trim();
  const configured = configuredEnv || DEFAULT_REMOTE_VIGOR_API_URL;
  const stripped = configured.replace(/\/api\/v1\/?$/i, '').replace(/\/+$/, '');

  if (stripped && /^https?:\/\//i.test(stripped)) {
    return stripped;
  }

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  if (!stripped || stripped === '/') {
    return origin;
  }

  return new URL(stripped, origin).toString().replace(/\/+$/, '');
}

const resolvedBaseUrl = resolveCatalystApiBaseUrl();
const expectedOrigin =
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'http://localhost:3000';

export const csrfProvider = new ServerCsrfTokenProvider();

export const httpTransport = new CatalystHttpTransport({
  baseUrl: resolvedBaseUrl,
  csrfProvider,
});

export const authRepo = new CatalystHttpAuthRepository(httpTransport, csrfProvider);
export const athleteRepo = new CatalystHttpAthleteRepository(httpTransport);
export const adminRepo = new CatalystHttpAdminRepository(httpTransport);

export const authBridge = new CatalystHostedAuthBridge({
  sdk: createBrowserCatalystWebAuthSdk(),
  authRepo,
  expectedOrigin,
});

export const catalystClient = {
  baseUrl: resolvedBaseUrl,
  csrfProvider,
  httpTransport,
  authRepo,
  athleteRepo,
  adminRepo,
  authBridge,
} as const;

export async function checkBackendHealth(): Promise<{ ok: boolean; latencyMs: number }> {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const startedAt = now();

  const probeJsonHealth = async (path: '/health' | '/api/v1/health'): Promise<boolean> => {
    try {
      const response = await fetch(`${resolvedBaseUrl}${path}`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return false;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        return false;
      }
      const data = (await response.json()) as { status?: string; success?: boolean } | null;
      return Boolean(data && (data.status === 'ok' || data.success === true));
    } catch {
      return false;
    }
  };

  if (await probeJsonHealth('/health')) {
    return { ok: true, latencyMs: Math.max(1, Math.round(now() - startedAt)) };
  }

  if (await probeJsonHealth('/api/v1/health')) {
    return { ok: true, latencyMs: Math.max(1, Math.round(now() - startedAt)) };
  }

  try {
    await authRepo.getMe();
    return { ok: true, latencyMs: Math.max(1, Math.round(now() - startedAt)) };
  } catch (err) {
    const serverResponded =
      typeof err === 'object' &&
      err !== null &&
      'origin' in err &&
      (err as { origin?: string }).origin === 'http_server';
    return {
      ok: serverResponded,
      latencyMs: Math.max(1, Math.round(now() - startedAt)),
    };
  }
}
