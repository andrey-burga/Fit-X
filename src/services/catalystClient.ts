/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — HTTP Client Singleton
 * Connects the React frontend (`src/`) to the Render + Neon PostgreSQL backend (`/api/v1`).
 */

export * from '../api/adapters/index.ts';
export * from '../api/contracts/repositories.ts';
export * from '../api/routing/authRouting.ts';

import {
  CatalystHttpAdminRepository,
  CatalystHttpAthleteRepository,
  CatalystHttpAuthRepository,
  CatalystHttpTransport,
  ServerCsrfTokenProvider,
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

export const csrfProvider = new ServerCsrfTokenProvider();

export const httpTransport = new CatalystHttpTransport({
  baseUrl: resolvedBaseUrl,
  csrfProvider,
  timeoutMs: 25000,
  maxRetries: 3,
  retryDelaysMs: [2000, 4000, 6000],
});

export const authRepo = new CatalystHttpAuthRepository(httpTransport, csrfProvider);
export const athleteRepo = new CatalystHttpAthleteRepository(httpTransport);
export const adminRepo = new CatalystHttpAdminRepository(httpTransport);

export const catalystClient = {
  baseUrl: resolvedBaseUrl,
  csrfProvider,
  httpTransport,
  authRepo,
  athleteRepo,
  adminRepo,
} as const;

let lastWarmupAtMs = 0;
const WARMUP_COOLDOWN_MS = 30_000;

/**
 * Fires a silent, non-blocking background health probe so Render free-tier
 * instances start waking up while the user reads the landing page or types credentials.
 */
export function warmupBackendSilently(): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const now = Date.now();
  if (now - lastWarmupAtMs < WARMUP_COOLDOWN_MS) {
    return;
  }
  lastWarmupAtMs = now;

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 20000) : undefined;
    void fetch(`${resolvedBaseUrl}/api/v1/health`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    })
      .catch(() => undefined)
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  } catch {
    // Silent background warmup must never affect UI
  }
}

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
