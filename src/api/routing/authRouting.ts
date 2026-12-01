/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — URL Pathname Router for `/auth/login`, `/auth/callback`, and `/accept-invitation`
 *
 * Uses standard Web History API (`window.location.pathname` + `pushState`/`popstate`) with
 * zero additional routing dependencies. Enforces same-origin redirect validation and explicitly
 * discards untrusted identity/role/session query parameters.
 */

import { CleanSlateRepositoryError } from '../contracts/repositories';

export const DEFAULT_POST_LOGIN_FALLBACK_PATH = '/dashboard-nutricional';

export type AppRouteId = 'workspace' | 'auth-login' | 'auth-callback' | 'accept-invitation' | 'legal';

export interface ParsedAppRoute {
  routeId: AppRouteId;
  pathname: string;
  search: string;
  isHttpModeRequested: boolean;
  safeNextPath: string;
  rejectedUnsafeRedirect: boolean;
  cancelled: boolean;
  loggedOut: boolean;
  catalystErrorCode: string | null;
  catalystErrorMessage: string | null;
  ignoredUntrustedParams: string[];
}

export const ROUTE_CHANGE_EVENT = 'vigorcore:routechange';

const UNTRUSTED_IDENTITY_QUERY_KEYS: ReadonlySet<string> = new Set([
  'uid',
  'user_id',
  'userid',
  'role',
  'userrole',
  'roleversion',
  'sessionepoch',
  'ep',
  'sid',
  'accountstatus',
  'isconfirmed',
  'emailverified',
  'token',
  'access_token',
  'id_token',
  'csrf',
  'csrftoken',
]);

function resolveRuntimeOriginFallback(): string {
  const loc = (globalThis as { location?: { origin?: string } }).location;
  return typeof loc?.origin === 'string' ? loc.origin : '';
}

export function resolveSafeSameOriginRedirect(
  requestedPath: string | undefined,
  expectedOrigin = resolveRuntimeOriginFallback(),
  fallbackPath = '/'
): string {
  const candidate = (requestedPath ?? fallbackPath).trim();
  if (!candidate || /[\r\n\0\\]/.test(candidate)) {
    throw new CleanSlateRepositoryError(
      'INVALID_AUTH_REDIRECT',
      'La ruta de redirección contiene caracteres prohibidos o está vacía.',
      400,
      { origin: 'client_synthetic' }
    );
  }

  if (candidate.startsWith('//')) {
    throw new CleanSlateRepositoryError(
      'OPEN_REDIRECT_BLOCKED',
      'Redirección protocol-relative bloqueada.',
      400,
      { origin: 'client_synthetic' }
    );
  }

  let parsedOrigin: URL;
  try {
    if (!expectedOrigin.trim()) {
      throw new Error('empty origin');
    }
    parsedOrigin = new URL(expectedOrigin);
  } catch {
    throw new CleanSlateRepositoryError(
      'INVALID_AUTH_ORIGIN',
      'El origen configurado para redirección debe ser una URL válida.',
      400,
      { origin: 'client_synthetic' }
    );
  }

  if (candidate.startsWith('/')) {
    const resolved = new URL(candidate, parsedOrigin.origin);
    if (resolved.origin !== parsedOrigin.origin) {
      throw new CleanSlateRepositoryError(
        'OPEN_REDIRECT_BLOCKED',
        'La ruta de redirección salió del origen permitido.',
        400,
        { origin: 'client_synthetic' }
      );
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  }

  let parsedCandidate: URL;
  try {
    parsedCandidate = new URL(candidate);
  } catch {
    throw new CleanSlateRepositoryError(
      'INVALID_AUTH_REDIRECT',
      'La URL de redirección tiene formato inválido.',
      400,
      { origin: 'client_synthetic' }
    );
  }

  const isLoopback =
    parsedCandidate.hostname === '127.0.0.1' || parsedCandidate.hostname === 'localhost';
  if (parsedCandidate.protocol !== 'https:' && !(isLoopback && parsedCandidate.protocol === 'http:')) {
    throw new CleanSlateRepositoryError(
      'INSECURE_AUTH_REDIRECT',
      'La redirección requiere HTTPS estricto.',
      400,
      { origin: 'client_synthetic' }
    );
  }

  if (parsedCandidate.origin !== parsedOrigin.origin) {
    throw new CleanSlateRepositoryError(
      'OPEN_REDIRECT_BLOCKED',
      `Redirección externa bloqueada (${parsedCandidate.origin} != ${parsedOrigin.origin}).`,
      400,
      { origin: 'client_synthetic' }
    );
  }

  return `${parsedCandidate.pathname}${parsedCandidate.search}${parsedCandidate.hash}`;
}

function normalizePathname(rawPathname: string): string {
  const trimmed = (rawPathname || '/').trim() || '/';
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.replace(/\/+$/, '') || '/';
  }
  return trimmed;
}

export function resolveRouteIdFromPathname(rawPathname: string): AppRouteId {
  const pathname = normalizePathname(rawPathname).toLowerCase();
  if (pathname === '/auth/login' || pathname === '/login') return 'auth-login';
  if (pathname === '/auth/callback') return 'auth-callback';
  if (pathname === '/accept-invitation' || pathname === '/aceptar-invitacion') {
    return 'accept-invitation';
  }
  if (
    pathname === '/legal' ||
    pathname === '/aviso-legal' ||
    pathname === '/privacidad' ||
    pathname === '/terminos' ||
    pathname === '/cookies'
  ) {
    return 'legal';
  }
  return 'workspace';
}

export function parseAppRoute(locationLike?: {
  pathname?: string;
  search?: string;
  origin?: string;
}): ParsedAppRoute {
  const loc =
    locationLike ??
    (typeof window !== 'undefined'
      ? window.location
      : { pathname: '/', search: '', origin: 'http://localhost' });

  const pathname = normalizePathname(loc.pathname ?? '/');
  const search = typeof loc.search === 'string' ? loc.search : '';
  const origin =
    typeof loc.origin === 'string' && loc.origin.trim() ? loc.origin : 'http://localhost';
  const params = new URLSearchParams(search);
  const routeId = resolveRouteIdFromPathname(pathname);

  const ignoredUntrustedParams: string[] = [];
  for (const key of Array.from(params.keys())) {
    if (UNTRUSTED_IDENTITY_QUERY_KEYS.has(key.toLowerCase())) {
      ignoredUntrustedParams.push(key);
    }
  }

  let safeNextPath = '/';
  let rejectedUnsafeRedirect = false;
  const rawNext = params.get('next');
  if (rawNext !== null && rawNext.trim() !== '') {
    try {
      const candidate = resolveSafeSameOriginRedirect(rawNext, origin, '/');
      const candidateUrl = new URL(candidate, origin);
      if (candidateUrl.pathname === '/auth/login' || candidateUrl.pathname === '/auth/callback') {
        safeNextPath = '/';
      } else {
        safeNextPath = candidate;
      }
    } catch {
      rejectedUnsafeRedirect = true;
      safeNextPath = '/';
    }
  }

  const rawRedirect = params.get('redirect');
  if (rawRedirect !== null && rawRedirect.trim() !== '') {
    try {
      resolveSafeSameOriginRedirect(rawRedirect, origin, '/');
    } catch {
      rejectedUnsafeRedirect = true;
    }
  }

  const rawError = params.get('error')?.trim() || '';
  const rawErrorDesc = params.get('error_description')?.trim() || '';
  const cancelled =
    params.get('cancelled') === '1' ||
    rawError.toLowerCase() === 'access_denied' ||
    rawError.toLowerCase() === 'user_cancelled' ||
    rawError.toLowerCase() === 'cancelled';

  const loggedOut = params.get('loggedOut') === '1';
  const explicitHttpParam = params.get('mode') === 'http';
  const isHttpModeRequested =
    explicitHttpParam || routeId === 'auth-login' || routeId === 'auth-callback';

  return {
    routeId,
    pathname,
    search,
    isHttpModeRequested,
    safeNextPath,
    rejectedUnsafeRedirect,
    cancelled,
    loggedOut,
    catalystErrorCode: rawError ? rawError.slice(0, 80) : null,
    catalystErrorMessage: rawErrorDesc ? rawErrorDesc.slice(0, 240) : null,
    ignoredUntrustedParams,
  };
}

export function buildPathWithPreservedMode(
  targetPathname: string,
  currentSearch = '',
  extraQuery: Record<string, string | undefined> = {}
): string {
  const cleanTarget = targetPathname.startsWith('/') ? targetPathname : `/${targetPathname}`;
  const [basePath, rawTargetQuery] = cleanTarget.split('?');
  const targetParams = new URLSearchParams(rawTargetQuery ?? '');
  const currentParams = new URLSearchParams(currentSearch);

  if (currentParams.get('mode') === 'http' && !targetParams.has('mode')) {
    targetParams.set('mode', 'http');
  }
  for (const [k, v] of Object.entries(extraQuery)) {
    if (typeof v === 'string' && v.trim() !== '') {
      targetParams.set(k, v.trim());
    }
  }
  const qs = targetParams.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

let isDispatchingRouteChange = false;

export function navigateBrowserPath(
  targetPath: string,
  options: { replace?: boolean; silent?: boolean } = {}
): void {
  if (typeof window === 'undefined' || typeof window.history === 'undefined') {
    return;
  }
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentUrl === targetPath) {
    return;
  }
  if (options.replace) {
    window.history.replaceState({}, '', targetPath);
  } else {
    window.history.pushState({}, '', targetPath);
  }
  if (!options.silent && !isDispatchingRouteChange) {
    isDispatchingRouteChange = true;
    try {
      window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT));
    } finally {
      isDispatchingRouteChange = false;
    }
  }
}
