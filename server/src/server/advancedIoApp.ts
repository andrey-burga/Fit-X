/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Phase 5.0 Express Adapter & Runtime Wiring for Zoho Catalyst Advanced I/O
 *
 * Security & Architectural Guarantees:
 * - Binds all 41 canonical `ROUTE_DEFINITIONS` via `CleanSlateApiDispatcher` (`ROUTE_CONTRACT_SPECS` parity).
 * - Normalizes Catalyst Advanced I/O mount prefixes (`/server/<functionName>/api/v1/...` -> `/api/v1/...`).
 * - Rejects path traversal (`..`, encoded `%2e%2e`, backslashes, null bytes) with `400 INVALID_REQUEST_PATH`.
 * - Enforces `HttpSecurityPolicy` (`allowedOrigins` explicit, zero `*`, `OPTIONS` preflight, Fetch Metadata, dual CSRF).
 * - Validates `__Host-vigor_session` `Set-Cookie` attributes before transmitting any session cookie.
 * - Redacts OAuth secrets, HMAC secrets, cookies, and authorization headers from HTTP errors and logs.
 * - NEVER automatically binds `app.listen()` on module import (compatible with Catalyst Advanced I/O).
 */

import express, {
  type Application,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  AuthGuardError,
  CleanSlateAuthGuard,
  ServerSessionTokenManager,
  type CatalystIdentitySnapshot,
  type ICatalystAuthRuntime,
  type IncomingHttpRequest,
  type USER_STATUS,
} from '../auth/cleanSlateAuthGuard.js';
import type { ICleanSlateNoSQLAdapter } from '../nosql/cleanSlateEngine.js';
import {
  KeyBuilders,
  type TableName,
  type UserAccountItem,
} from '../types/cleanSlate.js';
import { createTableProviders, type CatalystTableProvidersRegistry } from '../nosql/providers/index.js';
import { checkDbHealth, isDatabaseConfigured } from '../db/neonPool.js';
import { PostgresStoreAdapter } from '../db/postgresStoreAdapter.js';
import {
  CleanSlateApiDispatcher,
  ROUTE_DEFINITIONS,
  type ApiEndpointDefinition,
} from '../routes/apiRouterSchema.js';
import {
  CatalystAdminAppProvider,
  CatalystSeparatedAuthRuntime,
  HostedNativeCatalystAuthRuntime,
  redactSecretsFromString,
  type AdminSpoofDiagnosticEvent,
  type CatalystRuntimeAuthMode,
} from '../sdk/catalystSdkBridge.js';
import {
  assertStrictCookieAttributes,
  DEFAULT_ALLOWED_ORIGINS,
  HttpSecurityError,
  HttpSecurityPolicy,
  type CorsHandlingMode,
} from '../security/httpSecurityPolicy.js';
import {
  resolveFrontendBaseUrl,
  sendPasswordResetEmail,
} from '../services/emailService.js';
import { AdminGovernanceService } from '../services/adminGovernanceService.js';
import { AthleteDataService } from '../services/athleteDataService.js';

export class InvalidRequestPathError extends Error {
  public readonly statusCode = 400;
  public readonly code = 'INVALID_REQUEST_PATH';
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRequestPathError';
  }
}

/**
 * Strips Catalyst Advanced I/O `/server/<fnName>` prefix if present and rejects traversal attempts.
 */
export function normalizeCatalystPath(rawPath: string): string {
  const pathOnly = (rawPath || '/').split('?')[0] || '/';
  if (pathOnly.includes('\0') || pathOnly.includes('\\')) {
    throw new InvalidRequestPathError('Request path contains prohibited characters.');
  }

  let decodedForCheck: string;
  try {
    decodedForCheck = decodeURIComponent(pathOnly);
  } catch {
    throw new InvalidRequestPathError('Request path contains malformed percent-encoding.');
  }

  if (decodedForCheck.includes('\0') || decodedForCheck.includes('\\')) {
    throw new InvalidRequestPathError('Decoded request path contains prohibited characters.');
  }

  const rawSegments = pathOnly.split('/').filter(Boolean);
  const decodedSegments = decodedForCheck.split('/').filter(Boolean);
  if (
    rawSegments.some(s => s === '.' || s === '..') ||
    decodedSegments.some(s => s === '.' || s === '..')
  ) {
    throw new InvalidRequestPathError('Path traversal segments are strictly prohibited.');
  }

  // Strip Catalyst Advanced I/O prefix `/server/<functionName>` -> `/...`
  if (decodedSegments[0] === 'server' && decodedSegments.length >= 2) {
    const fnName = decodedSegments[1];
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(fnName)) {
      throw new InvalidRequestPathError('Invalid Catalyst Advanced I/O function prefix.');
    }
    const rest = rawSegments.slice(2);
    return rest.length > 0 ? `/${rest.join('/')}` : '/';
  }

  return rawSegments.length > 0 ? `/${rawSegments.join('/')}` : '/';
}

export function parseCookieHeader(rawCookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawCookieHeader) return out;
  for (const part of rawCookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name && val) {
      out[name] = val;
    }
  }
  return out;
}

function normalizeIncomingHeaders(
  headers: Request['headers']
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') {
      out[k.toLowerCase()] = v;
    } else if (Array.isArray(v) && v.length > 0) {
      out[k.toLowerCase()] = v.join(', ');
    }
  }
  return out;
}

const VALID_VIGOR_TABLES = new Set<TableName>([
  'Users',
  'UserData',
  'AdminInvitations',
  'AuditLogs',
  'SystemControl',
]);

function readExistingResponseHeader(
  res: Response,
  headerName: string
): string | string[] | number | undefined {
  const lowerTarget = headerName.toLowerCase();
  const names = typeof res.getHeaderNames === 'function' ? res.getHeaderNames() : [];
  const matchedName = names.find(n => n.toLowerCase() === lowerTarget) ?? headerName;
  const val = res.getHeader(matchedName);
  if (val === undefined) return undefined;
  if (typeof val === 'string') return val.trim().length > 0 ? val : undefined;
  if (Array.isArray(val)) return val.length > 0 ? val : undefined;
  return val;
}

function mergeVaryHeaderValues(
  existing: string | string[] | number | undefined,
  incoming: string
): string {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushTokens = (raw: string) => {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(trimmed);
      }
    }
  };
  if (typeof existing === 'string') {
    pushTokens(existing);
  } else if (Array.isArray(existing)) {
    for (const item of existing) pushTokens(String(item));
  }
  pushTokens(incoming);
  return out.join(', ');
}

function applyResponseHeadersSafely(
  res: Response,
  headers: Record<string, string>,
  options: { crossSiteCookies: boolean; requireSecureCookies?: boolean; corsMode?: CorsHandlingMode }
): void {
  for (const [hdrName, hdrVal] of Object.entries(headers)) {
    const lower = hdrName.toLowerCase();
    if (lower === 'set-cookie') {
      assertStrictCookieAttributes(hdrVal, {
        crossSiteCookies: options.crossSiteCookies,
        requireSecure: options.requireSecureCookies,
      });
      res.setHeader(hdrName, hdrVal);
      continue;
    }
    if (lower.startsWith('access-control-')) {
      if (options.corsMode === 'platform_managed') {
        continue;
      }
      if (readExistingResponseHeader(res, hdrName) !== undefined) {
        continue;
      }
      res.setHeader(hdrName, hdrVal);
      continue;
    }
    if (lower === 'vary') {
      const mergedVary = mergeVaryHeaderValues(readExistingResponseHeader(res, 'vary'), hdrVal);
      if (mergedVary) {
        res.setHeader('Vary', mergedVary);
      }
      continue;
    }
    res.setHeader(hdrName, hdrVal);
  }
}

export function parseTableIdMapFromEnv(
  rawJson: string | undefined
): Partial<Record<TableName, string>> | undefined {
  if (!rawJson || !rawJson.trim()) return undefined;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const out: Partial<Record<TableName, string>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (VALID_VIGOR_TABLES.has(k as TableName) && typeof v === 'string' && v.trim().length > 0) {
        out[k as TableName] = v.trim();
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

export interface RedactedRequestLogEntry {
  method: string;
  normalizedPath: string;
  status: number;
  durationMs: number;
  errorCode?: string;
}

export interface VigorCoreExpressAppDependencies {
  dispatcher: CleanSlateApiDispatcher;
  httpPolicy?: HttpSecurityPolicy;
  wrapDispatch?: (
    headers: Record<string, string | undefined>,
    fn: () => Promise<void>
  ) => Promise<void>;
  redactMessage?: (msg: string) => string;
  logger?: (entry: RedactedRequestLogEntry) => void;
  jsonBodyLimit?: string;
  serviceName?: string;
  requireSecureCookies?: boolean;
}

const SUPPORTED_DISPATCH_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);

export function createVigorCoreExpressApp(
  deps: VigorCoreExpressAppDependencies
): Application {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const redact = deps.redactMessage ?? ((msg: string) => redactSecretsFromString(msg));

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.use(express.json({ limit: deps.jsonBodyLimit ?? '300kb' }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const errObj = err as { type?: string; status?: number; message?: string };
    if (errObj.type === 'entity.too.large' || errObj.status === 413) {
      res.status(413).json({
        success: false,
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request JSON body exceeds maximum permitted size.',
      });
      return;
    }
    if (err instanceof SyntaxError || errObj.type === 'entity.parse.failed' || errObj.status === 400) {
      res.status(400).json({
        success: false,
        error: 'INVALID_JSON_BODY',
        message: 'Malformed JSON request body.',
      });
      return;
    }
    const safeMsg = redact(errObj.message || 'Internal request parsing failure.');
    console.error(
      JSON.stringify({
        event: 'VIGORCORE_EXPRESS_INTERNAL_ERROR',
        stage: 'json_body_middleware',
        message: safeMsg,
      })
    );
    res.status(500).json({
      success: false,
      error: 'INTERNAL_ERROR',
      message: safeMsg,
    });
  });

  const handleRequestAsync = async (req: Request, res: Response): Promise<void> => {
    const startMs = Date.now();
    let normalizedPath = req.path || '/';
    try {
      normalizedPath = normalizeCatalystPath(req.originalUrl || req.url || req.path || '/');
    } catch (err) {
      if (err instanceof InvalidRequestPathError) {
        deps.logger?.({
          method: req.method,
          normalizedPath: '[INVALID_PATH]',
          status: 400,
          durationMs: Date.now() - startMs,
          errorCode: err.code,
        });
        if (!res.headersSent && !res.writableEnded) {
          res.status(400).json({
            success: false,
            error: err.code,
            message: err.message,
          });
        }
        return;
      }
      throw err;
    }

    // Minimal health probe strictly reporting non-sensitive metadata (no secrets/env)
    if (
      req.method === 'GET' &&
      (normalizedPath === '/health' || normalizedPath === '/api/v1/health')
    ) {
      if (deps.httpPolicy && req.headers.origin) {
        try {
          const healthCors = deps.httpPolicy.buildCorsHeaders({
            method: 'GET',
            route: normalizedPath,
            headers: normalizeIncomingHeaders(req.headers),
          });
          applyResponseHeadersSafely(res, healthCors, {
            crossSiteCookies: deps.httpPolicy.isCrossSiteCookiesEnabled(),
            requireSecureCookies: deps.requireSecureCookies,
            corsMode: deps.httpPolicy.getCorsMode(),
          });
        } catch (err) {
          if (err instanceof HttpSecurityError) {
            if (!res.headersSent && !res.writableEnded) {
              res.status(err.statusCode).json({
                success: false,
                error: err.code,
                message: err.message,
              });
            }
            return;
          }
          throw err;
        }
      }
      const dbConfigured = isDatabaseConfigured();
      const dbConnected = dbConfigured ? await checkDbHealth() : false;
      const isHealthy = !dbConfigured || dbConnected;
      if (!res.headersSent && !res.writableEnded) {
        res.status(isHealthy ? 200 : 503).json({
          success: isHealthy,
          service: deps.serviceName ?? 'vigorcore-advanced-io',
          routeCount: ROUTE_DEFINITIONS.length,
          status: isHealthy ? 'ok' : 'degraded',
          database: {
            configured: dbConfigured,
            connected: dbConnected,
          },
        });
      }
      return;
    }

    const upperMethod = req.method.toUpperCase();
    if (!SUPPORTED_DISPATCH_METHODS.has(upperMethod)) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(405).json({
          success: false,
          error: 'METHOD_NOT_ALLOWED',
          message: `HTTP method '${upperMethod}' is not supported.`,
        });
      }
      return;
    }

    const headers = normalizeIncomingHeaders(req.headers);
    const cookies = parseCookieHeader(headers.cookie);

    const incomingReq: IncomingHttpRequest = {
      method: upperMethod,
      route: normalizedPath,
      clientIp: req.ip || req.socket?.remoteAddress || undefined,
      headers,
      cookies,
      query: req.query as Record<string, unknown>,
      body: req.body,
    };

    const executeDispatch = async () => {
      const result = await deps.dispatcher.dispatch(
        upperMethod as ApiEndpointDefinition['method'] | 'OPTIONS',
        normalizedPath,
        incomingReq
      );

      if (result.headers && !res.headersSent) {
        applyResponseHeadersSafely(res, result.headers, {
          crossSiteCookies: deps.httpPolicy?.isCrossSiteCookiesEnabled() ?? false,
          requireSecureCookies: deps.requireSecureCookies,
          corsMode: deps.httpPolicy?.getCorsMode(),
        });
      }

      const safeBody: Record<string, unknown> =
        result.body && typeof result.body === 'object'
          ? {
              ...result.body,
              ...(typeof result.body.message === 'string'
                ? { message: redact(result.body.message) }
                : {}),
            }
          : result.body;

      deps.logger?.({
        method: upperMethod,
        normalizedPath,
        status: result.status,
        durationMs: Date.now() - startMs,
        ...(typeof safeBody.error === 'string' ? { errorCode: safeBody.error } : {}),
      });

      if (res.headersSent || res.writableEnded) {
        return;
      }
      if (result.status === 204) {
        res.status(204).end();
        return;
      }
      res.status(result.status).json(safeBody);
    };

    try {
      if (deps.wrapDispatch && upperMethod !== 'OPTIONS') {
        await deps.wrapDispatch(headers, executeDispatch);
      } else {
        await executeDispatch();
      }
    } catch (err) {
      if (res.headersSent || res.writableEnded) {
        return;
      }
      let corsHeaders: Record<string, string> = {};
      if (deps.httpPolicy && headers.origin) {
        try {
          corsHeaders = deps.httpPolicy.buildCorsHeaders(incomingReq);
        } catch {
          corsHeaders = {};
        }
      }
      applyResponseHeadersSafely(res, corsHeaders, {
        crossSiteCookies: deps.httpPolicy?.isCrossSiteCookiesEnabled() ?? false,
        requireSecureCookies: deps.requireSecureCookies,
        corsMode: deps.httpPolicy?.getCorsMode(),
      });

      if (err instanceof AuthGuardError || err instanceof HttpSecurityError) {
        let safeMsg = err.code;
        try {
          safeMsg = redact(err.message);
        } catch {
          safeMsg = err.code;
        }
        try {
          deps.logger?.({
            method: upperMethod,
            normalizedPath,
            status: err.statusCode,
            durationMs: Date.now() - startMs,
            errorCode: err.code,
          });
        } catch {
          // ignore logger failures in error path
        }
        if (err instanceof AuthGuardError && err.retryAfterSec !== undefined) {
          res.setHeader('Retry-After', String(err.retryAfterSec));
        }
        res.status(err.statusCode).json({
          success: false,
          error: err.code,
          message: safeMsg,
        });
        return;
      }

      let safeMsg = 'Internal server error.';
      try {
        safeMsg = redact(err instanceof Error ? err.message : safeMsg);
      } catch {
        safeMsg = 'Internal server error.';
      }
      try {
        console.error(
          JSON.stringify({
            event: 'VIGORCORE_EXPRESS_INTERNAL_ERROR',
            stage: 'dispatch',
            method: upperMethod,
            normalizedPath,
            message: safeMsg,
          })
        );
      } catch {
        // ignore console failures in error path
      }
      try {
        deps.logger?.({
          method: upperMethod,
          normalizedPath,
          status: 500,
          durationMs: Date.now() - startMs,
          errorCode: 'INTERNAL_ERROR',
        });
      } catch {
        // ignore logger failures in error path
      }
      res.status(500).json({
        success: false,
        error: 'INTERNAL_ERROR',
        message: safeMsg,
      });
    }
  };

  app.use((req: Request, res: Response) => {
    void handleRequestAsync(req, res).catch((fatalErr: unknown) => {
      if (res.headersSent || res.writableEnded) {
        return;
      }
      let safeMsg = 'Internal server error.';
      try {
        safeMsg = redact(fatalErr instanceof Error ? fatalErr.message : safeMsg);
      } catch {
        safeMsg = 'Internal server error.';
      }
      try {
        console.error(
          JSON.stringify({
            event: 'VIGORCORE_EXPRESS_INTERNAL_ERROR',
            stage: 'unhandled_async',
            method: req.method || 'UNKNOWN',
            normalizedPath: req.path || '/',
            message: safeMsg,
          })
        );
      } catch {
        // ignore console failures in fatal error path
      }
      try {
        deps.logger?.({
          method: req.method || 'UNKNOWN',
          normalizedPath: req.path || '/',
          status: 500,
          durationMs: 0,
          errorCode: 'INTERNAL_ERROR',
        });
      } catch {
        // ignore logger failures in fatal error path
      }
      res.status(500).json({
        success: false,
        error: 'INTERNAL_ERROR',
        message: safeMsg,
      });
    });
  });

  return app;
}

export function parseAllowedOriginsEnv(
  rawOrigins: string | undefined,
  allowLoopbackOrigins = false
): string[] {
  const sourceList =
    rawOrigins && rawOrigins.trim()
      ? rawOrigins
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : allowLoopbackOrigins
        ? [...DEFAULT_ALLOWED_ORIGINS, 'http://localhost:3000', 'http://127.0.0.1:3000']
        : [...DEFAULT_ALLOWED_ORIGINS];

  if (sourceList.includes('*')) {
    throw new Error('INVALID_CORS_CONFIG: Wildcard `*` is strictly prohibited.');
  }

  for (const origin of sourceList) {
    const parsed = new URL(origin);
    const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (parsed.protocol !== 'https:' && !(allowLoopbackOrigins && isLoopback)) {
      throw new Error(`INSECURE_CORS_ORIGIN: Allowed origin '${origin}' must use HTTPS.`);
    }
  }
  return sourceList;
}

export function resolveCatalystRuntimeAuthMode(
  rawMode: string | undefined
): CatalystRuntimeAuthMode {
  const trimmed = (rawMode || '').trim();
  if (!trimmed || trimmed === 'external_oauth') {
    return 'external_oauth';
  }
  if (trimmed === 'hosted_native') {
    return 'hosted_native';
  }
  throw new Error(
    `INVALID_CATALYST_AUTH_MODE: Expected 'external_oauth' or 'hosted_native', got '${trimmed}'.`
  );
}

export function resolveCorsHandlingMode(
  rawMode: string | undefined
): CorsHandlingMode {
  const trimmed = (rawMode || '').trim();
  if (!trimmed || trimmed === 'express_enforced') {
    return 'express_enforced';
  }
  if (trimmed === 'platform_managed') {
    return 'platform_managed';
  }
  throw new Error(
    `INVALID_CORS_MODE: Expected 'express_enforced' or 'platform_managed', got '${trimmed}'.`
  );
}

export interface VigorCoreRuntimeBundle {
  app: Application;
  catalystAuthMode: CatalystRuntimeAuthMode;
  corsMode: CorsHandlingMode;
  adminProvider?: CatalystAdminAppProvider;
  hostedRuntime?: HostedNativeCatalystAuthRuntime;
  providers: CatalystTableProvidersRegistry;
  authRuntime: ICatalystAuthRuntime;
  sessionTokens: ServerSessionTokenManager;
  authGuard: CleanSlateAuthGuard;
  athleteService: AthleteDataService;
  adminService: AdminGovernanceService;
  httpPolicy: HttpSecurityPolicy;
  dispatcher: CleanSlateApiDispatcher;
}

function createPostgresBackedAuthRuntime(
  dbAdapter: ICleanSlateNoSQLAdapter
): ICatalystAuthRuntime {
  return {
    hasRequestCatalystUserCredential(): boolean {
      return false;
    },
    async getCurrentUserFromRequest(): Promise<CatalystIdentitySnapshot | null> {
      return null;
    },
    async getUserDetails(userId: string): Promise<CatalystIdentitySnapshot | null> {
      const user = await dbAdapter.fetchItem<UserAccountItem>(
        'Users',
        { pk: KeyBuilders.userPk(userId) },
        { consistent_read: true }
      );
      if (!user) return null;
      return {
        zuid: user.uid,
        user_id: user.uid,
        status: user.accountStatus === 'suspended' ? 'DISABLED' : 'ACTIVE',
        is_confirmed: Boolean(user.emailVerified),
        email_id: user.email,
        first_name: user.displayName,
      };
    },
    async updateUserStatus(userId: string, status: USER_STATUS): Promise<boolean> {
      const normalized = String(status).toUpperCase();
      const accountStatus =
        normalized === 'DISABLE' || normalized === 'DISABLED' ? 'suspended' : 'active';
      const res = await dbAdapter.updateItem<UserAccountItem>(
        'Users',
        { pk: KeyBuilders.userPk(userId) },
        { accountStatus, updatedAt: new Date().toISOString() }
      );
      return res.updated;
    },
    async sendPasswordReset(email: string): Promise<void> {
      const resetUrl = `${resolveFrontendBaseUrl()}/recuperar-password`;
      await sendPasswordResetEmail(email, resetUrl);
    },
  };
}

export function createVigorCoreProductionRuntimeFromEnv(
  envMap: Record<string, string | undefined> = process.env,
  overrides: {
    allowInsecureLoopbackForTest?: boolean;
    catalystAuthMode?: CatalystRuntimeAuthMode;
    corsMode?: CorsHandlingMode;
    adapterOverride?: ICleanSlateNoSQLAdapter;
    authRuntimeOverride?: ICatalystAuthRuntime;
    hostedAuthRuntimeOverride?: HostedNativeCatalystAuthRuntime;
    nowMsProvider?: () => number;
    nowSecProvider?: () => number;
    logger?: (entry: RedactedRequestLogEntry) => void;
    diagnosticLogger?: (entry: AdminSpoofDiagnosticEvent) => void;
    liveAtomicityVerifiedForSuperadminMutations?: boolean;
  } = {}
): VigorCoreRuntimeBundle {
  const allowLoopback =
    Boolean(overrides.allowInsecureLoopbackForTest) ||
    (envMap.NODE_ENV || '').trim().toLowerCase() !== 'production';
  const catalystAuthMode =
    overrides.catalystAuthMode ?? resolveCatalystRuntimeAuthMode(envMap.VIGOR_CATALYST_AUTH_MODE);
  const corsMode = overrides.corsMode ?? resolveCorsHandlingMode(envMap.VIGOR_CORS_MODE);

  let adminProvider: CatalystAdminAppProvider | undefined;
  let hostedRuntime: HostedNativeCatalystAuthRuntime | undefined;
  let providers: CatalystTableProvidersRegistry;
  let authRuntime: ICatalystAuthRuntime;

  const tableIdMap = parseTableIdMapFromEnv(envMap.VIGOR_NOSQL_TABLE_IDS_JSON);
  const providerOptions = tableIdMap
    ? { tableIdResolver: (tbl: TableName) => tableIdMap[tbl] ?? tbl }
    : undefined;

  const postgresAdapter =
    overrides.adapterOverride ?? (isDatabaseConfigured() ? new PostgresStoreAdapter() : undefined);
  const hasCatalystProjectConfig = Boolean(
    envMap.CATALYST_PROJECT_ID?.trim() && envMap.CATALYST_PROJECT_KEY?.trim()
  );

  if (postgresAdapter && (!hasCatalystProjectConfig || isDatabaseConfigured())) {
    providers = createTableProviders(postgresAdapter, providerOptions);
    if (overrides.authRuntimeOverride) {
      authRuntime = overrides.authRuntimeOverride;
    } else if (hasCatalystProjectConfig && catalystAuthMode === 'hosted_native') {
      hostedRuntime =
        overrides.hostedAuthRuntimeOverride ??
        HostedNativeCatalystAuthRuntime.fromEnvironment(envMap, {
          allowInsecureLoopbackForTest: allowLoopback,
          diagnosticLogger: overrides.diagnosticLogger,
        });
      authRuntime = hostedRuntime;
    } else if (hasCatalystProjectConfig) {
      adminProvider = CatalystAdminAppProvider.fromEnvironment(envMap, {
        allowInsecureLoopbackForTest: allowLoopback,
      });
      authRuntime = new CatalystSeparatedAuthRuntime({
        adminProvider,
        requireLiveInt08ForPasswordReset: envMap.VIGOR_ALLOW_RESET_WITHOUT_INT08 !== 'true',
        diagnosticLogger: overrides.diagnosticLogger,
      });
    } else {
      authRuntime = createPostgresBackedAuthRuntime(postgresAdapter);
    }
  } else if (catalystAuthMode === 'hosted_native') {
    hostedRuntime =
      overrides.hostedAuthRuntimeOverride ??
      HostedNativeCatalystAuthRuntime.fromEnvironment(envMap, {
        allowInsecureLoopbackForTest: allowLoopback,
        diagnosticLogger: overrides.diagnosticLogger,
      });
    providers = overrides.adapterOverride
      ? createTableProviders(overrides.adapterOverride, providerOptions)
      : createTableProviders(() => hostedRuntime!.getActiveRequestNoSQLClient(), providerOptions);
    authRuntime = overrides.authRuntimeOverride ?? hostedRuntime;
  } else {
    adminProvider = CatalystAdminAppProvider.fromEnvironment(envMap, {
      allowInsecureLoopbackForTest: allowLoopback,
    });
    providers = overrides.adapterOverride
      ? createTableProviders(overrides.adapterOverride, providerOptions)
      : createTableProviders(adminProvider.createNoSQLClient(), providerOptions);
    authRuntime =
      overrides.authRuntimeOverride ??
      new CatalystSeparatedAuthRuntime({
        adminProvider,
        requireLiveInt08ForPasswordReset:
          envMap.VIGOR_ALLOW_RESET_WITHOUT_INT08 !== 'true',
        diagnosticLogger: overrides.diagnosticLogger,
      });
  }

  const crossSiteCookies =
    (envMap.VIGOR_CROSS_SITE_COOKIES || '').trim().toLowerCase() === 'true';

  const effectiveSessionSecret =
    (envMap.VIGOR_SESSION_HMAC_SECRET || '').trim() ||
    ServerSessionTokenManager.generateStrongSecret(32);

  const sessionEnvMap: Record<string, string | undefined> = {
    ...envMap,
    VIGOR_SESSION_HMAC_SECRET: effectiveSessionSecret,
  };

  const baseSessionTokens = ServerSessionTokenManager.fromEnvironment(sessionEnvMap);
  const sessionTokens = overrides.nowSecProvider
    ? new ServerSessionTokenManager({
        activeSecret: effectiveSessionSecret,
        activeKeyId: envMap.VIGOR_SESSION_ACTIVE_KID || 'k1',
        environment: baseSessionTokens.getEnvironment(),
        nowSecProvider: overrides.nowSecProvider,
        crossSiteCookies,
      })
    : baseSessionTokens;

  const authGuard = new CleanSlateAuthGuard(
    authRuntime,
    providers.adapter,
    sessionTokens
  );

  const athleteService = new AthleteDataService(providers.adapter);
  const adminService = new AdminGovernanceService(
    providers.adapter,
    authRuntime,
    overrides.nowMsProvider ?? (() => Date.now()),
    {
      liveAtomicityVerifiedForSuperadminMutations:
        overrides.liveAtomicityVerifiedForSuperadminMutations ?? Boolean(postgresAdapter),
    }
  );

  const allowedOrigins = parseAllowedOriginsEnv(
    envMap.VIGOR_ALLOWED_ORIGINS || envMap.ALLOWED_ORIGINS || envMap.CORS_ORIGIN,
    allowLoopback
  );

  const httpPolicy = new HttpSecurityPolicy({
    allowedOrigins,
    corsMode,
    requireOriginOnMutations: true,
    enforceFetchMetadata: true,
    requireCsrfHeaderOnMutations: true,
    enforceSignedCsrfTokens: true,
    crossSiteCookies,
  });

  const dispatcher = new CleanSlateApiDispatcher(
    authGuard,
    athleteService,
    adminService,
    httpPolicy
  );

  const extraHmacSecrets: string[] = [];
  if (envMap.VIGOR_SESSION_HMAC_SECRET) {
    extraHmacSecrets.push(envMap.VIGOR_SESSION_HMAC_SECRET);
  }
  if (envMap.VIGOR_SESSION_PREVIOUS_SECRETS_JSON) {
    try {
      const parsedPrev = JSON.parse(envMap.VIGOR_SESSION_PREVIOUS_SECRETS_JSON);
      if (Array.isArray(parsedPrev)) {
        for (const item of parsedPrev) {
          if (item && typeof item.secret === 'string') {
            extraHmacSecrets.push(item.secret);
          }
        }
      }
    } catch {
      // ignore invalid JSON here; ServerSessionTokenManager validates it
    }
  }

  const app = createVigorCoreExpressApp({
    dispatcher,
    httpPolicy,
    wrapDispatch:
      catalystAuthMode === 'hosted_native' && hostedRuntime
        ? (hdrs, fn) => hostedRuntime!.runWithRequestContext(hdrs, fn)
        : undefined,
    redactMessage: msg => {
      const baseRedacted = adminProvider
        ? adminProvider.redactErrorMessage(msg)
        : hostedRuntime
          ? hostedRuntime.redactErrorMessage(msg)
          : msg;
      return redactSecretsFromString(baseRedacted, extraHmacSecrets);
    },
    logger: overrides.logger,
    serviceName: envMap.VIGOR_SERVICE_NAME || envMap.CATALYST_FUNCTION_NAME || 'vigorcore-server',
    requireSecureCookies: sessionTokens.isSecureCookieRequired(),
  });

  return {
    app,
    catalystAuthMode,
    corsMode,
    ...(adminProvider ? { adminProvider } : {}),
    ...(hostedRuntime ? { hostedRuntime } : {}),
    providers,
    authRuntime,
    sessionTokens,
    authGuard,
    athleteService,
    adminService,
    httpPolicy,
    dispatcher,
  };
}
