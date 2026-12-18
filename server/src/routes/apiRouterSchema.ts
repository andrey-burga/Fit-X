/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Phase 5.7 Unified Route Definitions, Endpoint Catalog & Dispatcher
 *
 * Single Source of Truth Architecture:
 * - `ROUTE_CONTRACT_SPECS` (`./routeContracts.ts`) holds the isomorphic metadata for all canonical routes.
 * - `ROUTE_DEFINITIONS` binds every one of those canonical specs to its executable backend
 *   handler, compiled path matcher, parameter sanitization, bound CSRF, RBAC, and anti-IDOR rules.
 * - `CLEAN_SLATE_ENDPOINT_CATALOG` is derived directly from `ROUTE_DEFINITIONS` (never duplicated).
 * - Legacy flat admin paths (`/api/v1/admin/invitations/revoke`, `/users/set-status`,
 *   `/users/set-role`, `/users/password-reset`) are removed and return `404 ROUTE_NOT_FOUND`.
 */

import crypto from 'node:crypto';
import type { IncomingHttpRequest, CleanSlateAuthGuard } from '../auth/cleanSlateAuthGuard.js';
import { AuthGuardError } from '../auth/cleanSlateAuthGuard.js';
import {
  assertStrictCookieAttributes,
  HttpSecurityError,
  HttpSecurityPolicy,
} from '../security/httpSecurityPolicy.js';
import {
  coerceLocaleFiniteNumber,
  DomainValidationError,
  validateExerciseCatalogPayload,
  validateFoodCatalogPayload,
  validateGlobalExercisesBulkImport,
  validateGlobalFoodsBulkImport,
  validateSafeIdentifier,
} from '../validators/domainValidators.js';
import { AdminGovernanceError, type AdminGovernanceService } from '../services/adminGovernanceService.js';
import { redactSecretsFromString } from '../sdk/catalystSdkBridge.js';
import type { AthleteDataService } from '../services/athleteDataService.js';
import { NutritionistService } from '../services/nutritionistService.js';
import {
  resolveFrontendBaseUrl,
  sendAdminInviteEmail,
  sendNutritionistInviteEmail,
} from '../services/emailService.js';
import {
  bulkImportGlobalFoods,
  createGlobalFood,
  deleteGlobalFood,
  listGlobalFoods,
  updateGlobalFood,
} from '../db/foodCatalogQueries.js';
import {
  bulkImportGlobalExercises,
  createGlobalExercise,
  deleteGlobalExercise,
  listGlobalExercises,
  updateGlobalExercise,
} from '../db/exerciseCatalogQueries.js';
import {
  estimateFoodWithGemini,
  GeminiAiError,
  generateRoutineCoachWithGemini,
  generateRoutineWithGemini,
  generateWeeklyCoachWithGemini,
  parseMealWithGemini,
} from '../services/geminiAiService.js';
import type { AdminInvitationItem, AuthoritativeActor, UserRole } from '../types/cleanSlate.js';
import {
  CANONICAL_ROUTE_COUNT,
  OPTIONS_PREFLIGHT_CONTRACT,
  ROUTE_CONTRACT_SPECS,
  type ContractAuthLevel,
  type ContractHttpMethod,
  type RouteContractSpec,
} from './routeContracts.js';

export { CANONICAL_ROUTE_COUNT, OPTIONS_PREFLIGHT_CONTRACT, ROUTE_CONTRACT_SPECS };
export type { RouteContractSpec };

export interface EndpointResponse {
  status: number;
  headers?: Record<string, string>;
  body: Record<string, unknown>;
}

export interface ApiEndpointDefinition {
  method: ContractHttpMethod;
  path: string;
  auth: ContractAuthLevel;
  replacesFirebaseMechanism: string;
  limitsAndNotes: string;
}

export type RouteParams = Record<string, string>;

export interface RouteHandlerContext {
  req: IncomingHttpRequest;
  params: RouteParams;
  corsHeaders: Record<string, string>;
  httpPolicy: HttpSecurityPolicy;
  authGuard: CleanSlateAuthGuard;
  athleteService: AthleteDataService;
  adminService: AdminGovernanceService;
  nutritionistService: NutritionistService;
  spec: RouteContractSpec;
}

export interface RouteDefinition extends RouteContractSpec {
  handler: (ctx: RouteHandlerContext) => Promise<EndpointResponse>;
}

function specById(id: string): RouteContractSpec {
  const found = ROUTE_CONTRACT_SPECS.find(spec => spec.id === id);
  if (!found) {
    throw new Error(`MISSING_ROUTE_CONTRACT_SPEC: Unknown route spec '${id}'.`);
  }
  return found;
}

function asPlainObject(raw: unknown, code = 'INVALID_REQUEST_BODY'): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainValidationError(code, 'Request body must be a JSON object.', 400);
  }
  return raw as Record<string, unknown>;
}

function queryStringParam(query: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!query || query[key] === undefined || query[key] === null) return undefined;
  const raw = Array.isArray(query[key]) ? query[key][0] : query[key];
  if (typeof raw !== 'string') {
    throw new DomainValidationError('INVALID_QUERY_PARAMETER', `Query parameter '${key}' must be a string.`, 400);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function queryIntParam(
  query: Record<string, unknown> | undefined,
  key: string,
  min: number,
  max: number
): number | undefined {
  if (!query || query[key] === undefined || query[key] === null || query[key] === '') return undefined;
  const raw = Array.isArray(query[key]) ? query[key][0] : query[key];
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new DomainValidationError(
      'INVALID_QUERY_PARAMETER',
      `Query parameter '${key}' must be an integer in [${min}, ${max}].`,
      400
    );
  }
  return parsed;
}

function queryBooleanParam(query: Record<string, unknown> | undefined, key: string): boolean | undefined {
  if (!query || query[key] === undefined || query[key] === null || query[key] === '') return undefined;
  const raw = Array.isArray(query[key]) ? query[key][0] : query[key];
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const norm = raw.trim().toLowerCase();
    if (norm === 'true' || norm === '1') return true;
    if (norm === 'false' || norm === '0') return false;
  }
  throw new DomainValidationError(
    'INVALID_QUERY_PARAMETER',
    `Query parameter '${key}' must be a boolean ('true' or 'false').`,
    400
  );
}

function generateEntityId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function readCsrfHeader(req: IncomingHttpRequest): string | undefined {
  if (!req.headers) return undefined;
  for (const [k, v] of Object.entries(req.headers)) {
    if (k.toLowerCase() === 'x-vigor-csrf' && typeof v === 'string' && v.trim() !== '') {
      return v.trim();
    }
  }
  return undefined;
}

function verifyBoundCsrfIfEnforced(
  ctx: Pick<RouteHandlerContext, 'req' | 'httpPolicy' | 'authGuard' | 'spec'>,
  actor: AuthoritativeActor
): void {
  if (!ctx.httpPolicy.isSignedCsrfEnforced()) return;
  if (ctx.spec.csrfPolicy !== 'signed_session_bound') return;

  const csrfToken = readCsrfHeader(ctx.req);
  if (!csrfToken) {
    throw new AuthGuardError(
      403,
      'CSRF_TOKEN_MISSING',
      `State-changing ${ctx.spec.method} request requires a server-issued X-Vigor-CSRF token.`
    );
  }
  if (!actor.sessionId) {
    throw new AuthGuardError(
      403,
      'CSRF_TOKEN_SESSION_MISMATCH',
      'Active signed session required to verify bound CSRF token.'
    );
  }
  ctx.authGuard.sessionTokens.verifyCsrfToken(csrfToken, {
    userId: actor.catalystUserId,
    sessionId: actor.sessionId,
    sessionEpoch: actor.sessionEpoch,
  });
}

async function authenticateForSpec(ctx: RouteHandlerContext): Promise<AuthoritativeActor> {
  const actor = await ctx.authGuard.authenticate(ctx.req, {
    allowTargetUidForAdmin: ctx.spec.allowTargetUidForAdmin,
    allowRoleFilterInQuery: ctx.spec.id === 'admin.users.list',
    allowAccountStatusFilterInQuery: ctx.spec.id === 'admin.users.list',
    requireSignedSession: ctx.spec.authPolicy === 'hmac_session',
    authPolicy: ctx.spec.authPolicy,
    requiresCatalystLiveCheck: ctx.spec.requiresCatalystLiveCheck,
  });
  verifyBoundCsrfIfEnforced(ctx, actor);
  if (!ctx.spec.allowedRoles.includes(actor.role)) {
    throw new AdminGovernanceError(
      'PERMISSION_DENIED',
      `Role '${actor.role}' is not authorized for ${ctx.spec.method} ${ctx.spec.path}.`,
      403
    );
  }
  return actor;
}

const VALID_ROLES: ReadonlySet<string> = new Set(['athlete', 'nutritionist', 'admin', 'superadmin']);
const VALID_ACCOUNT_STATUSES: ReadonlySet<string> = new Set(['active', 'suspended']);
const VALID_WORKOUT_STATUSES: ReadonlySet<string> = new Set(['in_progress', 'completed', 'abandoned']);
const VALID_GROCERY_FILTER_STATUSES: ReadonlySet<string> = new Set(['pending', 'bought', 'in_pantry', 'completed']);
const VALID_INVITE_STATUSES: ReadonlySet<string> = new Set(['pending', 'redeeming', 'redeemed', 'revoked', 'expired']);
const VALID_DIRECTORY_SORT_FIELDS: ReadonlySet<string> = new Set(['createdAt', 'displayName', 'email']);
const VALID_SORT_ORDERS: ReadonlySet<string> = new Set(['asc', 'desc']);
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YYYY_MM_RE = /^\d{4}-\d{2}$/;

function buildNormalizedActorPayload(
  actor: AuthoritativeActor & { uid?: string; userId?: string; status?: string }
) {
  const uid = String(actor.uid || actor.userId || actor.catalystUserId || '').trim();
  const status = actor.status || actor.accountStatus;
  return {
    ...actor,
    uid,
    userId: uid,
    catalystUserId: actor.catalystUserId || uid,
    status,
  };
}

function buildUnifiedAuthBody(
  actor: AuthoritativeActor & { uid?: string; userId?: string; status?: string },
  extras: Record<string, unknown> = {}
): Record<string, unknown> {
  const normalized = buildNormalizedActorPayload(actor);
  return {
    success: true,
    uid: normalized.uid,
    userId: normalized.uid,
    email: normalized.email,
    displayName: normalized.displayName,
    role: normalized.role,
    roleVersion: normalized.roleVersion,
    sessionEpoch: normalized.sessionEpoch,
    status: normalized.status,
    ...extras,
    user: normalized,
    actor: normalized,
  };
}

export const ROUTE_DEFINITIONS: readonly RouteDefinition[] = [
  {
    ...specById('auth.login'),
    handler: async ({ req, corsHeaders, authGuard }) => {
      const result = await authGuard.loginWithCredentials(req);
      assertStrictCookieAttributes(result.setCookieHeader, {
        crossSiteCookies: authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 200,
        headers: {
          ...corsHeaders,
          'Set-Cookie': result.setCookieHeader,
          'X-Vigor-CSRF-Token': result.csrfToken,
        },
        body: buildUnifiedAuthBody(result.actor, {
          sid: result.sid,
          expiresAt: result.expiresAt,
          expiresAtEpochSec: result.expiresAtEpochSec,
          absoluteExpiresAtEpochSec: result.absoluteExpiresAtEpochSec,
          csrfToken: result.csrfToken,
        }),
      };
    },
  },
  {
    ...specById('auth.registerInvite'),
    handler: async ({ req, corsHeaders, authGuard }) => {
      const result = await authGuard.registerWithInvitation(req);
      assertStrictCookieAttributes(result.setCookieHeader, {
        crossSiteCookies: authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 201,
        headers: {
          ...corsHeaders,
          'Set-Cookie': result.setCookieHeader,
          'X-Vigor-CSRF-Token': result.csrfToken,
        },
        body: buildUnifiedAuthBody(result.actor, {
          sid: result.sid,
          expiresAt: result.expiresAt,
          expiresAtEpochSec: result.expiresAtEpochSec,
          absoluteExpiresAtEpochSec: result.absoluteExpiresAtEpochSec,
          csrfToken: result.csrfToken,
          assignedRole: result.assignedRole,
          roleVersion: result.roleVersion,
          createdNewAccount: result.createdNewAccount,
        }),
      };
    },
  },
  {
    ...specById('auth.session.bootstrapProfile'),
    handler: async ({ req, corsHeaders, authGuard }) => {
      const result = await authGuard.bootstrapAuthenticatedProfile(req);
      assertStrictCookieAttributes(result.setCookieHeader, {
        crossSiteCookies: authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: authGuard.sessionTokens.isSecureCookieRequired(),
      });
      const {
        signedSessionCookie: _omitTok,
        setCookieHeader,
        csrfToken,
        sid,
        expiresAt,
        expiresAtEpochSec,
        absoluteExpiresAtEpochSec,
        ...safeActor
      } = result;
      return {
        status: 200,
        headers: {
          ...corsHeaders,
          'Set-Cookie': setCookieHeader,
          'X-Vigor-CSRF-Token': csrfToken,
        },
        body: buildUnifiedAuthBody(safeActor, {
          sid,
          expiresAt,
          expiresAtEpochSec,
          absoluteExpiresAtEpochSec,
          csrfToken,
        }),
      };
    },
  },
  {
    ...specById('auth.session.exchange'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const issued = await ctx.authGuard.issueSignedSession(actor);
      assertStrictCookieAttributes(issued.setCookieHeader, {
        crossSiteCookies: ctx.authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: ctx.authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 200,
        headers: {
          ...ctx.corsHeaders,
          'Set-Cookie': issued.setCookieHeader,
          'X-Vigor-CSRF-Token': issued.csrfToken,
        },
        body: buildUnifiedAuthBody(
          {
            ...actor,
            sessionId: issued.sid,
            sessionExpiresAtEpochSec: issued.expiresAtEpochSec,
          },
          {
            sid: issued.sid,
            expiresAt: issued.expiresAt,
            expiresAtEpochSec: issued.expiresAtEpochSec,
            absoluteExpiresAtEpochSec: issued.absoluteExpiresAtEpochSec,
            csrfToken: issued.csrfToken,
          }
        ),
      };
    },
  },
  {
    ...specById('auth.session.refresh'),
    handler: async ctx => {
      if (ctx.httpPolicy.isSignedCsrfEnforced()) {
        // Verify active session + bound CSRF BEFORE revoking old sid or revalidating user
        const preActor = await ctx.authGuard.authenticate(ctx.req, {
          requireSignedSession: true,
          authPolicy: 'hmac_session',
          requiresCatalystLiveCheck: false,
          isRefreshRequest: true,
        });
        verifyBoundCsrfIfEnforced(ctx, preActor);
      }
      const rotated = await ctx.authGuard.refreshSignedSession(ctx.req);
      assertStrictCookieAttributes(rotated.setCookieHeader, {
        crossSiteCookies: ctx.authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: ctx.authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 200,
        headers: {
          ...ctx.corsHeaders,
          'Set-Cookie': rotated.setCookieHeader,
          'X-Vigor-CSRF-Token': rotated.csrfToken,
        },
        body: buildUnifiedAuthBody(rotated.actor, {
          sid: rotated.sid,
          expiresAt: rotated.expiresAt,
          expiresAtEpochSec: rotated.expiresAtEpochSec,
          absoluteExpiresAtEpochSec: rotated.absoluteExpiresAtEpochSec,
          csrfToken: rotated.csrfToken,
        }),
      };
    },
  },
  {
    ...specById('auth.session.logout'),
    handler: async ctx => {
      if (ctx.httpPolicy.isSignedCsrfEnforced()) {
        const preActor = await ctx.authGuard.authenticate(ctx.req, {
          requireSignedSession: true,
          authPolicy: 'hmac_session',
          requiresCatalystLiveCheck: false,
          skipCatalystLiveRevalidation: true,
        });
        verifyBoundCsrfIfEnforced(ctx, preActor);
      }
      const loggedOut = await ctx.authGuard.logoutSession(ctx.req);
      assertStrictCookieAttributes(loggedOut.clearCookieHeader, {
        crossSiteCookies: ctx.authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: ctx.authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 200,
        headers: { ...ctx.corsHeaders, 'Set-Cookie': loggedOut.clearCookieHeader },
        body: {
          success: true,
          loggedOut: true,
          revokedSid: loggedOut.revokedSid,
        },
      };
    },
  },
  {
    ...specById('auth.session.revoke'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const scope = body.scope === 'all' ? 'all' : 'individual';
      if (scope === 'all') {
        const targetUid =
          body.targetUid !== undefined
            ? validateSafeIdentifier(body.targetUid, 'targetUid')
            : actor.catalystUserId;
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
        const res = await ctx.authGuard.revokeAllUserSessionsGlobally(actor, targetUid, reason);
        return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
      }
      const rawSid = body.sid !== undefined ? body.sid : actor.sessionId || '';
      const targetSid = validateSafeIdentifier(rawSid, 'sid');
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'individual_session_revoked';
      const res = await ctx.authGuard.revokeIndividualSession(actor, targetSid, reason);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('auth.me'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      if (actor.sessionId) {
        const csrfToken = ctx.authGuard.sessionTokens.issueCsrfToken(
          actor.catalystUserId,
          actor.sessionId,
          actor.sessionEpoch,
          actor.sessionExpiresAtEpochSec
        );
        return {
          status: 200,
          headers: { ...ctx.corsHeaders, 'X-Vigor-CSRF-Token': csrfToken },
          body: buildUnifiedAuthBody(actor, { sid: actor.sessionId, csrfToken }),
        };
      }
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: buildUnifiedAuthBody(actor),
      };
    },
  },
  {
    ...specById('athlete.workspace.get'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const cursor = queryStringParam(ctx.req.query, 'cursor');
      const maxPages = queryIntParam(ctx.req.query, 'maxPages', 1, 10);
      const workspace = await ctx.athleteService.hydrateAthleteWorkspace(actor, { cursor, maxPages });
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, workspace } };
    },
  },
  {
    ...specById('athlete.profile.patch'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const profile = await ctx.athleteService.updateOwnProfile(actor, body);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, profile } };
    },
  },
  {
    ...specById('athlete.onboarding.complete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const result = await ctx.athleteService.completeOnboarding(actor, {
        displayName: (body.displayName ?? body.name) as string,
        goal: body.goal as string,
        biometrics: body.biometrics as Record<string, unknown>,
        preferences: body.preferences as Record<string, unknown>,
      });
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...result } };
    },
  },
  {
    ...specById('athlete.meals.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const mealId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('meal');
      const item = await ctx.athleteService.logMeal(actor, mealId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, meal: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.meals.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      if (!startDate || !endDate || !ISO_DATE_PREFIX_RE.test(startDate) || !ISO_DATE_PREFIX_RE.test(endDate)) {
        throw new DomainValidationError(
          'INVALID_MEAL_QUERY',
          'Query parameters startDate and endDate matching YYYY-MM-DD are required.',
          400
        );
      }
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100) ?? 50;
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      const page = await ctx.athleteService.queryMealsByDateRange(actor, startDate, endDate, limit, startKey);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...page } };
    },
  },
  {
    ...specById('athlete.groceries.sync'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      if (!Array.isArray(body.items)) {
        throw new DomainValidationError('INVALID_GROCERY_BATCH', 'body.items must be an array.', 400);
      }
      if (body.items.length > 25) {
        throw new DomainValidationError(
          'BATCH_LIMIT_EXCEEDED',
          `Catalyst batch write limit is 25 items per HTTP request; received ${body.items.length}.`,
          400
        );
      }
      if (body.replaceExisting !== undefined && typeof body.replaceExisting !== 'boolean') {
        throw new DomainValidationError('INVALID_GROCERY_BATCH', 'replaceExisting must be boolean.', 400);
      }
      if (body.batchIndex !== undefined && (!Number.isInteger(body.batchIndex) || (body.batchIndex as number) < 0)) {
        throw new DomainValidationError('INVALID_GROCERY_BATCH', 'batchIndex must be a non-negative integer.', 400);
      }
      if (body.totalBatches !== undefined && (!Number.isInteger(body.totalBatches) || (body.totalBatches as number) < 1)) {
        throw new DomainValidationError('INVALID_GROCERY_BATCH', 'totalBatches must be an integer >= 1.', 400);
      }

      const normalizedItems = body.items.map((rawEntry, index) => {
        if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
          throw new DomainValidationError(
            'INVALID_GROCERY',
            `Grocery entry at index ${index} must be an object.`,
            400
          );
        }
        const entry = rawEntry as Record<string, unknown>;
        const id = validateSafeIdentifier(entry.id, `items[${index}].id`);
        const payload =
          entry.payload && typeof entry.payload === 'object' && !Array.isArray(entry.payload)
            ? (entry.payload as Record<string, unknown>)
            : entry;
        return { id, payload };
      });

      const result = await ctx.athleteService.syncMealPlanToGroceries(actor, normalizedItems, {
        replaceExisting: body.replaceExisting !== false,
      });
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...result } };
    },
  },
  {
    ...specById('athlete.workouts.start'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const workoutId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('wk');
      const item = await ctx.athleteService.startExecutedWorkout(actor, workoutId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, workout: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.workouts.logSet'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const workoutId = ctx.params.workoutId;
      if (body.executedWorkoutId !== undefined && String(body.executedWorkoutId).trim() !== workoutId) {
        throw new DomainValidationError(
          'WORKOUT_ID_MISMATCH',
          'body.executedWorkoutId does not match :workoutId path parameter.',
          400
        );
      }
      const setId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('set');
      const workoutStartedAt =
        typeof body.workoutStartedAt === 'string' && body.workoutStartedAt.trim()
          ? body.workoutStartedAt.trim()
          : undefined;
      const normalizedSetPayload: Record<string, unknown> = {
        ...body,
        executedWorkoutId: workoutId,
      };
      if (body.weightKg !== undefined) {
        normalizedSetPayload.weightKg = coerceLocaleFiniteNumber(body.weightKg);
      }
      if (body.reps !== undefined) {
        const parsedReps = coerceLocaleFiniteNumber(body.reps);
        normalizedSetPayload.reps = parsedReps !== undefined ? Math.round(parsedReps) : undefined;
      }
      if (body.rir !== undefined) {
        normalizedSetPayload.rir = coerceLocaleFiniteNumber(body.rir);
      }
      if (body.setNumber !== undefined) {
        const parsedSetNum = coerceLocaleFiniteNumber(body.setNumber);
        normalizedSetPayload.setNumber = parsedSetNum !== undefined ? Math.round(parsedSetNum) : undefined;
      }
      const item = await ctx.athleteService.logWorkoutSet(
        actor,
        setId,
        workoutStartedAt,
        normalizedSetPayload
      );
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, set: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.workouts.complete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const workoutId = ctx.params.workoutId;
      if (body.id !== undefined && String(body.id).trim() !== workoutId) {
        throw new DomainValidationError(
          'WORKOUT_ID_MISMATCH',
          'body.id does not match :workoutId path parameter.',
          400
        );
      }
      const finalStatus = body.finalStatus;
      if (finalStatus !== 'completed' && finalStatus !== 'abandoned') {
        throw new DomainValidationError(
          'INVALID_WORKOUT_STATUS',
          "finalStatus must be 'completed' or 'abandoned'.",
          400
        );
      }
      const startedAt =
        typeof body.startedAt === 'string' && body.startedAt.trim() ? body.startedAt.trim() : undefined;
      const summaryPatch: Record<string, unknown> = {};
      if (body.durationSeconds !== undefined && body.durationSeconds !== null && body.durationSeconds !== '') {
        const parsedDuration = coerceLocaleFiniteNumber(body.durationSeconds);
        if (parsedDuration === undefined) {
          throw new DomainValidationError(
            'INVALID_WORKOUT',
            'durationSeconds must be a valid finite number in [0, 86400].',
            400
          );
        }
        const roundedDuration = Math.round(parsedDuration);
        summaryPatch.durationSeconds =
          finalStatus === 'completed' ? Math.max(1, roundedDuration) : Math.max(0, roundedDuration);
      }
      if (body.sessionRpe !== undefined && body.sessionRpe !== null && body.sessionRpe !== '') {
        const parsedRpe = coerceLocaleFiniteNumber(body.sessionRpe);
        if (parsedRpe === undefined) {
          throw new DomainValidationError(
            'INVALID_WORKOUT',
            'sessionRpe must be a valid finite number in [1, 10].',
            400
          );
        }
        summaryPatch.sessionRpe = Math.round(parsedRpe * 10) / 10;
      }
      if (typeof body.notes === 'string') {
        summaryPatch.notes = body.notes;
      }
      const item = await ctx.athleteService.completeExecutedWorkout(
        actor,
        workoutId,
        startedAt,
        finalStatus,
        summaryPatch
      );
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, workout: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.cardio.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const cardioId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('cardio');
      const item = await ctx.athleteService.addCardioSession(actor, cardioId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, cardio: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.notifications.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const notificationId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('notif');
      const item = await ctx.athleteService.createNotification(actor, notificationId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, notification: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.recipes.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const recipeId = ctx.params.recipeId;
      if (body.id !== undefined && String(body.id).trim() !== recipeId) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.id does not match :recipeId path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.saveRecipe(actor, recipeId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, recipe: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.mealPlans.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const weekStart = ctx.params.weekStart;
      if (!YYYY_MM_DD_RE.test(weekStart)) {
        throw new DomainValidationError('INVALID_PATH_PARAMETER', 'weekStart must match YYYY-MM-DD.', 400);
      }
      if (body.weekStart !== undefined && String(body.weekStart).trim() !== weekStart) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.weekStart does not match :weekStart path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.saveMealPlan(actor, weekStart, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, mealPlan: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.routines.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const routineId = ctx.params.routineId;
      if (body.id !== undefined && String(body.id).trim() !== routineId) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.id does not match :routineId path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.saveWorkoutRoutine(actor, routineId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, routine: item.payload, item },
      };
    },
  },
  {
    ...specById('invitations.redeem'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const inviteId = validateSafeIdentifier(body.inviteId, 'inviteId');
      const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
      if (!rawToken) {
        throw new DomainValidationError('INVALID_INVITATION_TOKEN', 'Invitation token is required.', 400);
      }
      const res = await ctx.adminService.redeemInvitation(actor, inviteId, rawToken);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('admin.users.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const rawRole = queryStringParam(ctx.req.query, 'role');
      const rawStatus = queryStringParam(ctx.req.query, 'accountStatus');
      const emailVerified = queryBooleanParam(ctx.req.query, 'emailVerified');
      const searchQuery = queryStringParam(ctx.req.query, 'searchQuery');
      const sortBy = queryStringParam(ctx.req.query, 'sortBy');
      const sortOrder = queryStringParam(ctx.req.query, 'sortOrder');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');

      if (rawRole !== undefined && rawRole !== 'all' && !VALID_ROLES.has(rawRole)) {
        throw new DomainValidationError('INVALID_QUERY_PARAMETER', `Invalid role filter '${rawRole}'.`, 400);
      }
      if (rawStatus !== undefined && rawStatus !== 'all' && !VALID_ACCOUNT_STATUSES.has(rawStatus)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid accountStatus filter '${rawStatus}'.`,
          400
        );
      }
      if (sortBy !== undefined && !VALID_DIRECTORY_SORT_FIELDS.has(sortBy)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid sortBy '${sortBy}'. Must be 'createdAt', 'displayName', or 'email'.`,
          400
        );
      }
      if (sortOrder !== undefined && !VALID_SORT_ORDERS.has(sortOrder)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid sortOrder '${sortOrder}'. Must be 'asc' or 'desc'.`,
          400
        );
      }

      const page = await ctx.adminService.listDirectoryUsers(actor, {
        role: rawRole && rawRole !== 'all' ? (rawRole as UserRole) : undefined,
        accountStatus:
          rawStatus && rawStatus !== 'all' ? (rawStatus as 'active' | 'suspended') : undefined,
        emailVerified,
        searchQuery,
        sortBy: sortBy as 'createdAt' | 'displayName' | 'email' | undefined,
        sortOrder: sortOrder as 'asc' | 'desc' | undefined,
        limit,
        startKey,
      });

      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, items: page.items, users: page.items, nextStartKey: page.nextStartKey },
      };
    },
  },
  {
    ...specById('admin.stats.get'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const stats = await ctx.adminService.getAdminStats(actor);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, stats } };
    },
  },
  {
    ...specById('admin.overview.get'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const overview = await ctx.adminService.getPlatformOverview(actor);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, overview } };
    },
  },
  {
    ...specById('admin.users.detail'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const detail = await ctx.adminService.getAdminUserDetail(actor, ctx.params.uid);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...detail } };
    },
  },
  {
    ...specById('admin.invitations.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const targetEmail = typeof body.targetEmail === 'string' ? body.targetEmail.trim() : '';
      const rawRole = body.targetRole === undefined ? 'athlete' : String(body.targetRole);
      if (rawRole !== 'athlete' && rawRole !== 'nutritionist' && rawRole !== 'admin') {
        throw new AdminGovernanceError(
          'PRIVILEGE_ESCALATION_BLOCKED',
          `Invitation targetRole '${rawRole}' is not permitted.`,
          403
        );
      }
      const res = await ctx.adminService.createInvitation(actor, targetEmail, rawRole);
      const inviteUrl = `${resolveFrontendBaseUrl()}/accept-invitation?inviteId=${encodeURIComponent(res.inviteId)}&token=${encodeURIComponent(res.rawToken)}`;
      void sendAdminInviteEmail(targetEmail, inviteUrl, rawRole).catch(err => {
        console.error(
          JSON.stringify({
            event: 'EMAIL_SEND_ERROR',
            flow: 'admin_invite',
            message: err instanceof Error ? err.message : 'Unknown error',
          })
        );
      });
      return { status: 201, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('admin.invitations.revoke'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const inviteId = ctx.params.inviteId;
      if (body.inviteId !== undefined && String(body.inviteId).trim() !== inviteId) {
        throw new DomainValidationError(
          'PARAM_BODY_MISMATCH',
          'body.inviteId does not match :inviteId path parameter.',
          400
        );
      }
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
      const res = await ctx.adminService.revokeInvitation(actor, inviteId, reason);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('admin.users.setStatus'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const targetUid = ctx.params.uid;
      if (body.targetUid !== undefined && String(body.targetUid).trim() !== targetUid) {
        throw new DomainValidationError(
          'PARAM_BODY_MISMATCH',
          'body.targetUid does not match :uid path parameter.',
          400
        );
      }
      const newStatus = body.newStatus;
      if (newStatus !== 'active' && newStatus !== 'suspended') {
        throw new DomainValidationError(
          'INVALID_ACCOUNT_STATUS',
          "newStatus must be 'active' or 'suspended'.",
          400
        );
      }
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
      const user = await ctx.adminService.setUserStatus(actor, targetUid, newStatus, reason);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, user } };
    },
  },
  {
    ...specById('admin.users.setRole'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const targetUid = ctx.params.uid;
      if (body.targetUid !== undefined && String(body.targetUid).trim() !== targetUid) {
        throw new DomainValidationError(
          'PARAM_BODY_MISMATCH',
          'body.targetUid does not match :uid path parameter.',
          400
        );
      }
      const newRole = body.newRole;
      if (typeof newRole !== 'string' || !VALID_ROLES.has(newRole)) {
        throw new DomainValidationError(
          'INVALID_ROLE',
          "newRole must be 'athlete', 'nutritionist', 'admin', or 'superadmin'.",
          400
        );
      }
      const user = await ctx.adminService.setUserRole(actor, targetUid, newRole as UserRole, {
        idempotencyKey:
          typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim()
            : undefined,
        reason:
          typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined,
      });
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, user } };
    },
  },
  {
    ...specById('admin.users.passwordReset'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const targetUid = ctx.params.uid;
      if (body.targetUid !== undefined && String(body.targetUid).trim() !== targetUid) {
        throw new DomainValidationError(
          'PARAM_BODY_MISMATCH',
          'body.targetUid does not match :uid path parameter.',
          400
        );
      }
      const res = await ctx.adminService.requestAdminPasswordReset(actor, targetUid);
      return { status: 200, headers: ctx.corsHeaders, body: { ...res } };
    },
  },
  {
    ...specById('admin.auditLogs.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const month = queryStringParam(ctx.req.query, 'month');
      const targetUid = queryStringParam(ctx.req.query, 'targetUid');
      const actorUid = queryStringParam(ctx.req.query, 'actorUid');
      const action = queryStringParam(ctx.req.query, 'action');
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');

      if (month !== undefined && !YYYY_MM_RE.test(month)) {
        throw new DomainValidationError('INVALID_QUERY_PARAMETER', 'month must match YYYY-MM.', 400);
      }
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (startDate && endDate && (!ISO_DATE_PREFIX_RE.test(startDate) || !ISO_DATE_PREFIX_RE.test(endDate) || startDate > endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) are required.',
          400
        );
      }

      const safeTargetUid = targetUid ? validateSafeIdentifier(targetUid, 'targetUid') : undefined;
      const safeActorUid = actorUid ? validateSafeIdentifier(actorUid, 'actorUid') : undefined;
      const useGlobalTimeline = !month && !safeTargetUid && !safeActorUid && !(startDate && endDate);

      const page = await ctx.adminService.listAuditLogs(actor, {
        month,
        targetUid: safeTargetUid,
        actorUid: safeActorUid,
        globalTimeline: useGlobalTimeline,
        dateRangeIso: startDate && endDate ? [startDate, endDate] : undefined,
        limit,
        startKey,
      });

      const items =
        action && action !== 'all' ? page.items.filter(entry => entry.action === action) : page.items;

      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, items, logs: items, nextStartKey: page.nextStartKey },
      };
    },
  },
  // ==================== PHASE 4.2.3: 11 RECONCILED ATHLETE ROUTES ====================
  {
    ...specById('athlete.biometrics.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.saveBiometrics(actor, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, biometrics: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.preferences.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.savePreferences(actor, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, preferences: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.meals.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteMeal(actor, ctx.params.mealId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.recipes.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteRecipe(actor, ctx.params.recipeId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.groceries.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const groceryId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('gr');
      const item = await ctx.athleteService.addManualGrocery(actor, groceryId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, grocery: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.groceries.patchStatus'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.toggleGroceryStatus(actor, ctx.params.groceryId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, grocery: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.groceries.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteGrocery(actor, ctx.params.groceryId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.routines.setDefault'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.activateWorkoutRoutine(actor, ctx.params.routineId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, routine: res.routine, routines: res.routines } };
    },
  },
  {
    ...specById('athlete.routines.activate'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.activateWorkoutRoutine(actor, ctx.params.routineId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, routine: res.routine, routines: res.routines } };
    },
  },
  {
    ...specById('athlete.cardio.update'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const cardioId = ctx.params.cardioId;
      if (body.id !== undefined && String(body.id).trim() !== cardioId) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.id does not match :cardioId path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.updateCardioSession(actor, cardioId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, cardio: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.cardio.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteCardioSession(actor, ctx.params.cardioId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.workouts.executed.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteExecutedWorkout(actor, ctx.params.workoutId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.notifications.markRead'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.markNotificationRead(
        actor,
        ctx.params.notificationId,
        body
      );
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, notification: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.notifications.markAllRead'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.markAllNotificationsRead(actor);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  // ==================== PHASE 5.7: 12 COMPLETED CANONICAL ROUTES (TOTAL 53) ====================
  {
    ...specById('athlete.workouts.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const rawStatus = queryStringParam(ctx.req.query, 'status');
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');

      if (rawStatus !== undefined && !VALID_WORKOUT_STATUSES.has(rawStatus)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid workout status '${rawStatus}'.`,
          400
        );
      }
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (startDate && endDate && (!ISO_DATE_PREFIX_RE.test(startDate) || !ISO_DATE_PREFIX_RE.test(endDate) || startDate > endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) matching YYYY-MM-DD are required.',
          400
        );
      }

      const page = await ctx.athleteService.listExecutedWorkouts(actor, {
        status: rawStatus as 'in_progress' | 'completed' | 'abandoned' | undefined,
        startDate,
        endDate,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          workouts: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.workouts.getDetail'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const detail = await ctx.athleteService.getExecutedWorkoutDetail(actor, ctx.params.workoutId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...detail } };
    },
  },
  {
    ...specById('athlete.routines.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      const page = await ctx.athleteService.listWorkoutRoutines(actor, { limit, startKey });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          routines: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.routines.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.createWorkoutRoutine(actor, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, routine: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.routines.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteWorkoutRoutine(actor, ctx.params.routineId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.mesocycles.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      const page = await ctx.athleteService.listMesocycles(actor, { limit, startKey });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          mesocycles: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.mesocycles.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const item = await ctx.athleteService.createMesocycle(actor, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, mesocycle: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.mesocycles.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const mesocycleId = ctx.params.mesocycleId;
      if (body.id !== undefined && String(body.id).trim() !== mesocycleId) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.id does not match :mesocycleId path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.saveMesocycle(actor, mesocycleId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, mesocycle: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.mesocycles.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteMesocycle(actor, ctx.params.mesocycleId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.recipes.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      const page = await ctx.athleteService.listRecipes(actor, { limit, startKey });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          recipes: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.mealPlans.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      const page = await ctx.athleteService.listMealPlans(actor, { limit, startKey });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          mealPlans: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.groceries.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const rawStatus = queryStringParam(ctx.req.query, 'status');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if (rawStatus !== undefined && !VALID_GROCERY_FILTER_STATUSES.has(rawStatus)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid grocery status filter '${rawStatus}'.`,
          400
        );
      }
      const page = await ctx.athleteService.listGroceries(actor, {
        status: rawStatus,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          groceries: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.groceries.clearCompleted'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.clearCompletedGroceries(actor);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('athlete.cardio.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (startDate && endDate && (!ISO_DATE_PREFIX_RE.test(startDate) || !ISO_DATE_PREFIX_RE.test(endDate) || startDate > endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) matching YYYY-MM-DD are required.',
          400
        );
      }
      const page = await ctx.athleteService.listCardioSessions(actor, {
        startDate,
        endDate,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          cardioSessions: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.notifications.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const unreadOnly = queryBooleanParam(ctx.req.query, 'unreadOnly');
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (startDate && endDate && (!ISO_DATE_PREFIX_RE.test(startDate) || !ISO_DATE_PREFIX_RE.test(endDate) || startDate > endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) matching YYYY-MM-DD are required.',
          400
        );
      }
      const page = await ctx.athleteService.listNotifications(actor, {
        unreadOnly,
        startDate,
        endDate,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          notifications: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.notifications.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deleteNotification(actor, ctx.params.notificationId);
      return { status: 200, headers: ctx.corsHeaders, body: { success: true, ...res } };
    },
  },
  {
    ...specById('admin.invitations.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const email = queryStringParam(ctx.req.query, 'email');
      const rawStatus = queryStringParam(ctx.req.query, 'status');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if (rawStatus !== undefined && rawStatus !== 'all' && !VALID_INVITE_STATUSES.has(rawStatus)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          `Invalid invitation status filter '${rawStatus}'.`,
          400
        );
      }
      const res = await ctx.adminService.listInvitations(actor, {
        email,
        status:
          rawStatus && rawStatus !== 'all'
            ? (rawStatus as AdminInvitationItem['status'])
            : undefined,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: res.items,
          invitations: res.items,
          nextStartKey: res.nextStartKey,
          queryStrategy: res.queryStrategy,
          ...(res.indexLimitationNote ? { indexLimitationNote: res.indexLimitationNote } : {}),
        },
      };
    },
  },
  {
    ...specById('athlete.meals.update'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const mealId = ctx.params.mealId;
      if (body.id !== undefined && String(body.id).trim() !== mealId) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.id does not match :mealId path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.updateMealLog(actor, mealId, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, meal: item.payload, item },
      };
    },
  },
  {
    ...specById('athlete.dailyLogs.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (
        startDate &&
        endDate &&
        (!YYYY_MM_DD_RE.test(startDate) || !YYYY_MM_DD_RE.test(endDate) || startDate > endDate)
      ) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) matching YYYY-MM-DD are required.',
          400
        );
      }
      const page = await ctx.athleteService.listDailyLogs(actor, {
        startDate,
        endDate,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          dailyLogs: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.dailyLogs.put'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const date = ctx.params.date;
      if (!YYYY_MM_DD_RE.test(date)) {
        throw new DomainValidationError('INVALID_PATH_PARAMETER', 'date must match YYYY-MM-DD.', 400);
      }
      if (body.date !== undefined && String(body.date).trim() !== date) {
        throw new DomainValidationError(
          'RESOURCE_ID_MISMATCH',
          'body.date does not match :date path parameter.',
          400
        );
      }
      const item = await ctx.athleteService.upsertDailyLog(actor, date, body);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, dailyLog: item.payload, item },
      };
    },
  },
  {
    ...specById('auth.changePassword'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const result = await ctx.authGuard.changeOwnPassword(ctx.req, actor);
      assertStrictCookieAttributes(result.setCookieHeader, {
        crossSiteCookies: ctx.authGuard.sessionTokens.isCrossSiteCookiesEnabled(),
        requireSecure: ctx.authGuard.sessionTokens.isSecureCookieRequired(),
      });
      return {
        status: 200,
        headers: {
          ...ctx.corsHeaders,
          'Set-Cookie': result.setCookieHeader,
          'X-Vigor-CSRF-Token': result.csrfToken,
        },
        body: buildUnifiedAuthBody(result.actor, {
          sid: result.sid,
          expiresAt: result.expiresAt,
          expiresAtEpochSec: result.expiresAtEpochSec,
          absoluteExpiresAtEpochSec: result.absoluteExpiresAtEpochSec,
          csrfToken: result.csrfToken,
        }),
      };
    },
  },
  {
    ...specById('athlete.biometricLogs.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const startDate = queryStringParam(ctx.req.query, 'startDate');
      const endDate = queryStringParam(ctx.req.query, 'endDate');
      const limit = queryIntParam(ctx.req.query, 'limit', 1, 100);
      const startKey = queryStringParam(ctx.req.query, 'startKey');
      if ((startDate && !endDate) || (!startDate && endDate)) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'startDate and endDate must both be provided together.',
          400
        );
      }
      if (
        startDate &&
        endDate &&
        (!YYYY_MM_DD_RE.test(startDate) || !YYYY_MM_DD_RE.test(endDate) || startDate > endDate)
      ) {
        throw new DomainValidationError(
          'INVALID_QUERY_PARAMETER',
          'Valid startDate and endDate (startDate <= endDate) matching YYYY-MM-DD are required.',
          400
        );
      }
      const page = await ctx.athleteService.listBiometricLogs(actor, {
        startDate,
        endDate,
        limit,
        startKey,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: page.items,
          biometricLogs: page.items.map(i => i.payload),
          nextStartKey: page.nextStartKey,
        },
      };
    },
  },
  {
    ...specById('athlete.biometricLogs.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const logId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('biolog');
      const item = await ctx.athleteService.recordBiometricLog(actor, logId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: { success: true, biometricLog: item.payload, item },
      };
    },
  },
  {
    ...specById('ai.parseMeal'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const result = await parseMealWithGemini(actor.catalystUserId, {
        description: body.description,
        mealMoment: body.mealMoment,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          items: result.items,
          summary: result.summary,
        },
      };
    },
  },
  {
    ...specById('ai.weeklyCoach'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const forceRefresh = body.forceRefresh === true;
      const cacheOnly = body.cacheOnly === true;
      let windowDays: 14 | 28 | undefined;
      if (body.windowDays !== undefined && body.windowDays !== null && body.windowDays !== '') {
        if (body.windowDays !== 14 && body.windowDays !== 28) {
          throw new DomainValidationError(
            'INVALID_WINDOW_DAYS',
            'windowDays debe ser 14 o 28.',
            400
          );
        }
        windowDays = body.windowDays;
      }
      const result = await generateWeeklyCoachWithGemini(actor, ctx.athleteService, {
        forceRefresh,
        cacheOnly,
        ...(windowDays ? { windowDays } : {}),
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          ...result,
        },
      };
    },
  },
  {
    ...specById('ai.generateRoutine'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const result = await generateRoutineWithGemini(actor, ctx.athleteService, {
        goal: body.goal,
        daysPerWeek: body.daysPerWeek,
        experienceLevel: body.experienceLevel,
        focusNotes: body.focusNotes,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          ...result,
        },
      };
    },
  },
  {
    ...specById('ai.routineCoach'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const forceRefresh = body.forceRefresh === true;
      const cacheOnly = body.cacheOnly === true;
      let windowDays: 28 | 42 | undefined;
      if (body.windowDays !== undefined && body.windowDays !== null && body.windowDays !== '') {
        if (body.windowDays !== 28 && body.windowDays !== 42) {
          throw new DomainValidationError(
            'INVALID_WINDOW_DAYS',
            'windowDays debe ser 28 o 42.',
            400
          );
        }
        windowDays = body.windowDays;
      }
      const result = await generateRoutineCoachWithGemini(actor, ctx.athleteService, {
        forceRefresh,
        cacheOnly,
        ...(windowDays ? { windowDays } : {}),
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          ...result,
        },
      };
    },
  },
  {
    ...specById('foods.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const [rawGlobal, rawPersonalItems] = await Promise.all([
        listGlobalFoods(),
        ctx.athleteService.listPersonalFoods(actor),
      ]);
      const globalFoods = rawGlobal.map(item => ({
        ...item,
        origin: 'global' as const,
      }));
      const personalFoods = rawPersonalItems.map(item => ({
        ...(item.payload as Record<string, unknown>),
        id: String(item.payload?.id ?? item.entityId),
        origin: 'personal' as const,
        sourceLabel: String(item.payload?.sourceLabel || 'Personal'),
        createdAt: String(item.payload?.createdAt || item.createdAt),
      }));
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          globalFoods,
          personalFoods,
          foods: [...personalFoods, ...globalFoods],
        },
      };
    },
  },
  {
    ...specById('athlete.foods.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const foodId =
        body.id !== undefined ? validateSafeIdentifier(body.id, 'id') : generateEntityId('food');
      const item = await ctx.athleteService.createPersonalFood(actor, foodId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          food: {
            ...item.payload,
            origin: 'personal',
            sourceLabel: 'Personal',
          },
          item,
        },
      };
    },
  },
  {
    ...specById('athlete.foods.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deletePersonalFood(actor, ctx.params.foodId);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, ...res },
      };
    },
  },
  {
    ...specById('admin.foods.create'),
    handler: async ctx => {
      await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const validated = validateFoodCatalogPayload(body);
      const customId =
        body.id !== undefined && body.id !== null && String(body.id).trim() !== ''
          ? validateSafeIdentifier(body.id, 'id')
          : undefined;
      const food = await createGlobalFood({
        ...validated,
        ...(customId ? { id: customId } : {}),
      });
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          food: {
            ...food,
            origin: 'global' as const,
          },
        },
      };
    },
  },
  {
    ...specById('admin.foods.import'),
    handler: async ctx => {
      await authenticateForSpec(ctx);
      const rawBody = ctx.req.body;
      const rawItems = Array.isArray(rawBody)
        ? rawBody
        : asPlainObject(rawBody).items;
      const validatedItems = validateGlobalFoodsBulkImport(rawItems);
      const result = await bulkImportGlobalFoods(validatedItems);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          insertedCount: result.insertedCount,
          updatedCount: result.updatedCount,
          items: result.items.map(food => ({
            ...food,
            origin: 'global' as const,
          })),
        },
      };
    },
  },
  {
    ...specById('admin.foods.update'),
    handler: async ctx => {
      await authenticateForSpec(ctx);
      const foodId = ctx.params.foodId;
      const body = asPlainObject(ctx.req.body);
      const validated = validateFoodCatalogPayload(body);
      const updated = await updateGlobalFood(foodId, validated);
      if (!updated) {
        throw new DomainValidationError(
          'FOOD_NOT_FOUND',
          `Alimento global '${foodId}' no encontrado.`,
          404
        );
      }
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          food: {
            ...updated,
            origin: 'global' as const,
          },
        },
      };
    },
  },
  {
    ...specById('admin.foods.delete'),
    handler: async ctx => {
      await authenticateForSpec(ctx);
      const foodId = ctx.params.foodId;
      const deleted = await deleteGlobalFood(foodId);
      if (!deleted) {
        throw new DomainValidationError(
          'FOOD_NOT_FOUND',
          `Alimento global '${foodId}' no encontrado.`,
          404
        );
      }
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, deleted: true, foodId },
      };
    },
  },
  {
    ...specById('ai.estimateFood'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const result = await estimateFoodWithGemini(actor.catalystUserId, {
        name: body.name,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          ...result,
        },
      };
    },
  },
  {
    ...specById('exercises.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const [rawGlobal, rawPersonalItems] = await Promise.all([
        listGlobalExercises(),
        ctx.athleteService.listPersonalExercises(actor),
      ]);
      const globalExercises = rawGlobal.map(item => ({
        ...item,
        scope: 'global' as const,
      }));
      const personalExercises = rawPersonalItems.map(item => ({
        ...(item.payload as Record<string, unknown>),
        id: String(item.payload?.id ?? item.entityId),
        scope: 'personal' as const,
        createdAt: String(item.payload?.createdAt || item.createdAt),
      }));
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          globalExercises,
          personalExercises,
          exercises: [...personalExercises, ...globalExercises],
        },
      };
    },
  },
  {
    ...specById('athlete.exercises.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const exerciseId =
        body.id !== undefined && body.id !== null && String(body.id).trim() !== ''
          ? validateSafeIdentifier(body.id, 'id')
          : generateEntityId('ex');
      const item = await ctx.athleteService.createPersonalExercise(actor, exerciseId, body);
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          exercise: {
            ...item.payload,
            scope: 'personal',
          },
          item,
        },
      };
    },
  },
  {
    ...specById('athlete.exercises.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const res = await ctx.athleteService.deletePersonalExercise(actor, ctx.params.exerciseId);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, ...res },
      };
    },
  },
  {
    ...specById('admin.exercises.create'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const validated = validateExerciseCatalogPayload(body);
      const customId =
        body.id !== undefined && body.id !== null && String(body.id).trim() !== ''
          ? validateSafeIdentifier(body.id, 'id')
          : undefined;
      const exercise = await createGlobalExercise({
        ...validated,
        ...(customId ? { id: customId } : {}),
      });
      await ctx.adminService.recordCatalogAuditEvent(actor, {
        action: 'global_exercise_created',
        targetId: exercise.id,
        reason: `Creación de ejercicio global: ${exercise.name} (${exercise.muscleSubgroup})`,
        changes: {
          name: exercise.name,
          muscleSubgroup: exercise.muscleSubgroup,
          equipment: exercise.equipment,
          trackingMode: exercise.trackingMode,
        },
      });
      return {
        status: 201,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          exercise: {
            ...exercise,
            scope: 'global' as const,
          },
        },
      };
    },
  },
  {
    ...specById('admin.exercises.import'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const rawBody = ctx.req.body;
      const rawItems = Array.isArray(rawBody)
        ? rawBody
        : asPlainObject(rawBody).items;
      const validatedItems = validateGlobalExercisesBulkImport(rawItems);
      const result = await bulkImportGlobalExercises(validatedItems);
      await ctx.adminService.recordCatalogAuditEvent(actor, {
        action: 'global_exercises_imported',
        targetId: 'global_exercises',
        reason: `Importación masiva de ejercicios (${result.insertedCount} nuevos, ${result.updatedCount} actualizados)`,
        changes: {
          insertedCount: result.insertedCount,
          updatedCount: result.updatedCount,
          totalItems: result.items.length,
        },
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          insertedCount: result.insertedCount,
          updatedCount: result.updatedCount,
          items: result.items.map(exercise => ({
            ...exercise,
            scope: 'global' as const,
          })),
        },
      };
    },
  },
  {
    ...specById('admin.exercises.update'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const exerciseId = ctx.params.exerciseId;
      const body = asPlainObject(ctx.req.body);
      const validated = validateExerciseCatalogPayload(body);
      const updated = await updateGlobalExercise(exerciseId, validated);
      if (!updated) {
        throw new DomainValidationError(
          'EXERCISE_NOT_FOUND',
          `Ejercicio global '${exerciseId}' no encontrado.`,
          404
        );
      }
      await ctx.adminService.recordCatalogAuditEvent(actor, {
        action: 'global_exercise_updated',
        targetId: updated.id,
        reason: `Actualización de ejercicio global: ${updated.name}`,
        changes: {
          name: updated.name,
          muscleSubgroup: updated.muscleSubgroup,
          equipment: updated.equipment,
          trackingMode: updated.trackingMode,
        },
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: {
          success: true,
          exercise: {
            ...updated,
            scope: 'global' as const,
          },
        },
      };
    },
  },
  {
    ...specById('admin.exercises.delete'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const exerciseId = ctx.params.exerciseId;
      const deleted = await deleteGlobalExercise(exerciseId);
      if (!deleted) {
        throw new DomainValidationError(
          'EXERCISE_NOT_FOUND',
          `Ejercicio global '${exerciseId}' no encontrado.`,
          404
        );
      }
      await ctx.adminService.recordCatalogAuditEvent(actor, {
        action: 'global_exercise_deleted',
        targetId: exerciseId,
        reason: `Eliminación de ejercicio global: ${exerciseId}`,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, deleted: true, exerciseId },
      };
    },
  },
  {
    ...specById('nutritionist.clients.list'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const clients = await ctx.nutritionistService.listClients(actor);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, clients },
      };
    },
  },
  {
    ...specById('nutritionist.clients.invite'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const email = typeof body.email === 'string' ? body.email : '';
      const coachNote = typeof body.coachNote === 'string' ? body.coachNote : undefined;
      const res = await ctx.nutritionistService.inviteClient(actor, email, coachNote);
      const appUrl = `${resolveFrontendBaseUrl()}/guia-y-ajustes`;
      const nutritionistName = (actor.displayName || actor.email || 'Tu nutricionista').trim();
      void sendNutritionistInviteEmail(res.client.email, nutritionistName, appUrl).catch(err => {
        console.error(
          JSON.stringify({
            event: 'EMAIL_SEND_ERROR',
            flow: 'nutritionist_invite',
            message: err instanceof Error ? err.message : 'Unknown error',
          })
        );
      });
      return {
        status: res.alreadyPending ? 200 : 201,
        headers: ctx.corsHeaders,
        body: { success: true, ...res },
      };
    },
  },
  {
    ...specById('nutritionist.clients.overview'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const overview = await ctx.nutritionistService.getClientOverview(actor, ctx.params.clientId);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, overview },
      };
    },
  },
  {
    ...specById('nutritionist.clients.logs'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const days = queryIntParam(ctx.req.query, 'days', 1, 30) ?? 14;
      const result = await ctx.nutritionistService.getClientLogs(actor, ctx.params.clientId, days);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, ...result },
      };
    },
  },
  {
    ...specById('nutritionist.clients.targets.update'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const result = await ctx.nutritionistService.updateClientTargets(actor, ctx.params.clientId, {
        base: asPlainObject(body.base, 'INVALID_TARGETS') as {
          calories: number;
          protein: number;
          carbs: number;
          fats: number;
        },
        strength:
          body.strength !== undefined
            ? (asPlainObject(body.strength, 'INVALID_TARGETS') as {
                carbs?: number;
                fats?: number;
                carbsDeltaG?: number;
                fatsDeltaG?: number;
              })
            : undefined,
        longRun:
          body.longRun !== undefined
            ? (asPlainObject(body.longRun, 'INVALID_TARGETS') as {
                carbs?: number;
                fats?: number;
                carbsDeltaG?: number;
                fatsDeltaG?: number;
              })
            : undefined,
        coachNote: typeof body.coachNote === 'string' ? body.coachNote : undefined,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, ...result },
      };
    },
  },
  {
    ...specById('client.nutritionist.get'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const result = await ctx.nutritionistService.getMyNutritionist(actor);
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, ...result },
      };
    },
  },
  {
    ...specById('client.nutritionist.respond'),
    handler: async ctx => {
      const actor = await authenticateForSpec(ctx);
      const body = asPlainObject(ctx.req.body);
      const action = body.action === 'accept' || body.action === 'revoke' ? body.action : ('' as 'accept' | 'revoke');
      const link = await ctx.nutritionistService.respondToInvite(actor, {
        linkId: typeof body.linkId === 'string' ? body.linkId : undefined,
        nutritionistId: typeof body.nutritionistId === 'string' ? body.nutritionistId : undefined,
        action,
      });
      return {
        status: 200,
        headers: ctx.corsHeaders,
        body: { success: true, link },
      };
    },
  },
];

interface CompiledRouteEntry {
  def: RouteDefinition;
  segments: string[];
  paramPositions: Array<{ index: number; name: string }>;
  isStatic: boolean;
}

function compileRouteTable(definitions: readonly RouteDefinition[]): CompiledRouteEntry[] {
  const seenMethodPath = new Set<string>();
  const compiled: CompiledRouteEntry[] = [];

  for (const def of definitions) {
    const key = `${def.method} ${def.path}`;
    if (seenMethodPath.has(key)) {
      throw new Error(`DUPLICATE_ROUTE_DEFINITION: ${key}`);
    }
    seenMethodPath.add(key);

    const segments = def.path.split('/').filter(Boolean);
    const paramPositions: Array<{ index: number; name: string }> = [];
    segments.forEach((seg, index) => {
      if (seg.startsWith(':')) {
        const name = seg.slice(1).trim();
        if (!name) {
          throw new Error(`INVALID_ROUTE_PARAM_SYNTAX: ${key}`);
        }
        paramPositions.push({ index, name });
      }
    });

    const declaredParams = new Set(def.pathParams);
    const patternParams = new Set(paramPositions.map(p => p.name));
    if (
      declaredParams.size !== patternParams.size ||
      [...declaredParams].some(name => !patternParams.has(name))
    ) {
      throw new Error(`ROUTE_PARAM_CONTRACT_MISMATCH: ${key}`);
    }

    compiled.push({
      def,
      segments,
      paramPositions,
      isStatic: paramPositions.length === 0,
    });
  }

  // Verify exact parity with ROUTE_CONTRACT_SPECS
  if (definitions.length !== ROUTE_CONTRACT_SPECS.length) {
    throw new Error(
      `ROUTE_TABLE_INCOMPLETE: Expected ${ROUTE_CONTRACT_SPECS.length} routes, got ${definitions.length}.`
    );
  }
  for (const spec of ROUTE_CONTRACT_SPECS) {
    if (!seenMethodPath.has(`${spec.method} ${spec.path}`)) {
      throw new Error(`MISSING_ROUTE_IMPLEMENTATION: ${spec.method} ${spec.path}`);
    }
  }

  // Sort static routes before parameterized routes to eliminate ambiguity
  compiled.sort((a, b) => Number(b.isStatic) - Number(a.isStatic));
  return compiled;
}

const COMPILED_ROUTE_TABLE = compileRouteTable(ROUTE_DEFINITIONS);

export const CLEAN_SLATE_ENDPOINT_CATALOG: ApiEndpointDefinition[] = ROUTE_DEFINITIONS.map(def => ({
  method: def.method,
  path: def.path,
  auth: def.auth,
  replacesFirebaseMechanism: def.replacesFirebaseMechanism,
  limitsAndNotes: def.limitsAndNotes,
}));

export function matchCompiledRoute(
  method: ContractHttpMethod,
  rawPath: string
): { def: RouteDefinition; params: RouteParams } | null {
  const pathOnly = rawPath.split('?')[0] || '/';
  const incomingSegments = pathOnly.split('/').filter(Boolean);

  for (const entry of COMPILED_ROUTE_TABLE) {
    if (entry.def.method !== method) continue;
    if (entry.segments.length !== incomingSegments.length) continue;

    const params: RouteParams = {};
    let matched = true;
    for (let i = 0; i < entry.segments.length; i++) {
      const expectedSeg = entry.segments[i];
      const actualRawSeg = incomingSegments[i];
      if (expectedSeg.startsWith(':')) {
        const paramName = expectedSeg.slice(1);
        let decoded: string;
        try {
          decoded = decodeURIComponent(actualRawSeg);
        } catch {
          throw new DomainValidationError(
            'INVALID_PATH_PARAMETER',
            `Malformed percent-encoding in path parameter '${paramName}'.`,
            400
          );
        }
        params[paramName] = validateSafeIdentifier(decoded, paramName);
      } else if (expectedSeg !== actualRawSeg) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return { def: entry.def, params };
    }
  }
  return null;
}

export class CleanSlateApiDispatcher {
  private readonly httpPolicy: HttpSecurityPolicy;
  private readonly nutritionistService: NutritionistService;

  constructor(
    private authGuard: CleanSlateAuthGuard,
    private athleteService: AthleteDataService,
    private adminService: AdminGovernanceService,
    httpPolicy?: HttpSecurityPolicy
  ) {
    this.httpPolicy = httpPolicy ?? new HttpSecurityPolicy();
    this.nutritionistService = new NutritionistService(athleteService.getDb());
  }

  async dispatch(
    method: ApiEndpointDefinition['method'] | 'OPTIONS',
    path: string,
    req: IncomingHttpRequest
  ): Promise<EndpointResponse> {
    let corsHeaders: Record<string, string> = { Vary: 'Origin' };
    try {
      corsHeaders = this.httpPolicy.buildCorsHeaders(req);

      if (method === 'OPTIONS') {
        return {
          status: 204,
          headers: corsHeaders,
          body: { success: true },
        };
      }

      const matched = matchCompiledRoute(method, path);
      if (!matched) {
        corsHeaders = this.httpPolicy.assertCsrfAndOriginForRequest(method, req);
        return {
          status: 404,
          headers: corsHeaders,
          body: { success: false, error: 'ROUTE_NOT_FOUND' },
        };
      }

      corsHeaders = this.httpPolicy.assertCsrfAndOriginForRequest(method, req, matched.def.csrfPolicy);
      const enrichedReq: IncomingHttpRequest = req.route ? req : { ...req, route: path };

      return await matched.def.handler({
        req: enrichedReq,
        params: matched.params,
        corsHeaders,
        httpPolicy: this.httpPolicy,
        authGuard: this.authGuard,
        athleteService: this.athleteService,
        adminService: this.adminService,
        nutritionistService: this.nutritionistService,
        spec: matched.def,
      });
    } catch (err) {
      if (err instanceof HttpSecurityError) {
        return {
          status: err.statusCode,
          headers: err.code === 'CORS_ORIGIN_REJECTED' ? { Vary: 'Origin' } : corsHeaders,
          body: { success: false, error: err.code, message: err.message },
        };
      }
      if (err instanceof AuthGuardError) {
        const headers: Record<string, string> = {
          ...corsHeaders,
          ...(err.clearCookieHeader ? { 'Set-Cookie': err.clearCookieHeader } : {}),
          ...(err.retryAfterSec !== undefined ? { 'Retry-After': String(err.retryAfterSec) } : {}),
        };
        return {
          status: err.statusCode,
          headers,
          body: { success: false, error: err.code, message: err.message },
        };
      }
      if (err instanceof DomainValidationError) {
        return {
          status: err.statusCode,
          headers: corsHeaders,
          body: { success: false, error: err.code, message: err.message },
        };
      }
      if (err instanceof AdminGovernanceError) {
        return {
          status: err.statusCode,
          headers: corsHeaders,
          body: { success: false, error: err.code, message: err.message },
        };
      }
      if (err instanceof GeminiAiError) {
        return {
          status: err.statusCode,
          headers: corsHeaders,
          body: { success: false, error: err.code, message: err.message },
        };
      }
      let safeMsg = 'Unknown internal dispatcher failure.';
      try {
        safeMsg = redactSecretsFromString(err instanceof Error ? err.message : safeMsg);
      } catch {
        safeMsg = 'Unknown internal dispatcher failure.';
      }
      try {
        console.error(
          JSON.stringify({
            event: 'VIGORCORE_DISPATCH_UNHANDLED_ERROR',
            method,
            path,
            message: safeMsg,
          })
        );
      } catch {
        // ignore console errors during 500 reporting
      }
      return {
        status: 500,
        headers: corsHeaders,
        body: {
          success: false,
          error: 'INTERNAL_ERROR',
          message: safeMsg,
        },
      };
    }
  }
}
