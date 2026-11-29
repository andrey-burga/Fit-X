/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore Phase 5.12 — Test Suite 44:
 * CORS Header Deduplication, NoSQL Table/Index ID Fallback & Hardened `/auth/session/exchange` + `/bootstrap-profile`
 *
 * Scope Classification: LOCAL_VERIFIED (Loopback `127.0.0.1:0` only).
 * Zero remote Catalyst operations. Zero Production changes.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { NoSQL } from '@zcatalyst/nosql';

import {
  CleanSlateAuthGuard,
  ServerSessionTokenManager,
  type CatalystIdentitySnapshot,
  type ICatalystAuthRuntime,
  type IncomingHttpRequest,
} from '../src/auth/cleanSlateAuthGuard.js';
import {
  CatalystLiveNoSQLAdapter,
  CleanSlateInMemoryNoSQLAdapter,
} from '../src/nosql/cleanSlateEngine.js';
import { createTableProviders } from '../src/nosql/providers/index.js';
import { KeyBuilders, type UserAccountItem } from '../src/types/cleanSlate.js';
import { CleanSlateApiDispatcher } from '../src/routes/apiRouterSchema.js';
import {
  createVigorCoreExpressApp,
  createVigorCoreProductionRuntimeFromEnv,
} from '../src/server/advancedIoApp.js';
import { AdminGovernanceService } from '../src/services/adminGovernanceService.js';
import { AthleteDataService } from '../src/services/athleteDataService.js';
import { HttpSecurityPolicy } from '../src/security/httpSecurityPolicy.js';

function createStubAuthRuntime(
  resolveFn: (req: IncomingHttpRequest) => Promise<CatalystIdentitySnapshot | null>
): ICatalystAuthRuntime {
  return {
    getCurrentUserFromRequest: resolveFn,
    getUserDetails: async () => null,
    sendPasswordReset: async () => {},
    updateUserStatus: async () => true,
  };
}

function buildSeededUser(overrides: Partial<UserAccountItem> = {}): UserAccountItem {
  const uid = overrides.uid ?? '136967000000099001';
  const email = overrides.email ?? 'athlete512@vigorcore.lat';
  const nowIso = '2026-06-01T12:00:00.000Z';
  return {
    pk: KeyBuilders.userPk(uid),
    uid,
    email,
    normalizedEmail: email.toLowerCase(),
    displayName: 'Athlete 512',
    role: 'athlete',
    roleVersion: 1,
    sessionEpoch: 1,
    accountStatus: 'active',
    emailVerified: true,
    authProvider: 'catalyst_auth',
    directorySegment: KeyBuilders.directorySegment(uid),
    onboardingCompleted: true,
    onboardingStep: 3,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastSignInAt: nowIso,
    ...overrides,
  };
}

test('Phase 5.12 [LOCAL_VERIFIED / PASS-LOOPBACK] Pre-existing Access-Control-Allow-Origin and Vary are never duplicated in express_enforced or error paths', async () => {
  const hmacSecret = ServerSessionTokenManager.generateStrongSecret(32);
  const adapter = new CleanSlateInMemoryNoSQLAdapter();
  const runtime = createVigorCoreProductionRuntimeFromEnv(
    {
      VIGOR_CATALYST_AUTH_MODE: 'external_oauth',
      VIGOR_CORS_MODE: 'express_enforced',
      VIGORCORE_CATALYST_PROJECT_ID: 'proj_cors_512',
      CATALYST_PROJECT_KEY: 'projkey_cors_512',
      VIGORCORE_DEPLOYMENT_ENVIRONMENT: 'Development',
      VIGOR_ENVIRONMENT: 'development',
      VIGORCORE_CATALYST_API_DOMAIN: 'http://127.0.0.1:9999',
      VIGORCORE_CATALYST_ACCOUNTS_URL: 'http://127.0.0.1:9998',
      CATALYST_ADMIN_CLIENT_ID: '1000.CORSCLIENT512',
      CATALYST_ADMIN_CLIENT_SECRET: 'secret_cors_512',
      CATALYST_ADMIN_REFRESH_TOKEN: '1000.refresh_cors_512',
      VIGOR_SESSION_HMAC_SECRET: hmacSecret,
      VIGOR_ALLOWED_ORIGINS: 'https://app.vigorcore.lat',
      VIGOR_CROSS_SITE_COOKIES: 'true',
    },
    {
      allowInsecureLoopbackForTest: true,
      adapterOverride: adapter,
      authRuntimeOverride: createStubAuthRuntime(async () => ({
        zuid: '999001',
        user_id: '136967000000099001',
        email_id: 'athlete512@vigorcore.lat',
        first_name: 'Atleta',
        last_name: 'Vigor',
        is_confirmed: true,
        status: 'ACTIVE',
      })),
    }
  );

  // Simulate Catalyst gateway pre-injecting CORS + Vary headers before passing request into Express
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', 'https://app.vigorcore.lat');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin, Accept-Encoding');
    runtime.app(req, res);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const apiUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /health must keep single ACAO header & deduplicated Vary
    const healthRes = await fetch(`${apiUrl}/api/v1/health`, {
      headers: { Origin: 'https://app.vigorcore.lat' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://app.vigorcore.lat');
    assert.equal(healthRes.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(healthRes.headers.get('vary'), 'Origin, Accept-Encoding');

    // 2. Successful /auth/session/bootstrap-profile sets cookie & CSRF without duplicating ACAO
    const bootRes = await fetch(`${apiUrl}/api/v1/auth/session/bootstrap-profile`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'Sec-Fetch-Site': 'cross-site',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer zoho_bearer_tok_512_ok',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.headers.get('access-control-allow-origin'), 'https://app.vigorcore.lat');
    assert.equal(bootRes.headers.get('vary'), 'Origin, Accept-Encoding');
    assert.ok(bootRes.headers.get('set-cookie')?.includes('vigor_session='));
    assert.ok(bootRes.headers.get('x-vigor-csrf-token'));

    // 3. Error path (POST /auth/session/exchange missing/failing or 403) also keeps single ACAO
    const errRes = await fetch(`${apiUrl}/api/v1/athlete/workspace`, {
      headers: { Origin: 'https://app.vigorcore.lat' },
    });
    assert.equal(errRes.status, 401);
    assert.equal(errRes.headers.get('access-control-allow-origin'), 'https://app.vigorcore.lat');
    assert.equal(errRes.headers.get('vary'), 'Origin, Accept-Encoding');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('Phase 5.12 [LOCAL_VERIFIED / PASS-LOOPBACK] /auth/session/exchange handles BigInt/string sessionEpoch, corrupt records (403), SDK failure (401 redacted), and Data Store failures (503, zero 500)', async () => {
  const hmacSecret = ServerSessionTokenManager.generateStrongSecret(32);
  const tokenMgr = new ServerSessionTokenManager({
    activeSecret: hmacSecret,
    activeKeyId: 'k1',
    environment: 'development',
  });
  const adapter = new CleanSlateInMemoryNoSQLAdapter();

  let authMode: 'ok' | 'sdk_throws_with_secret' = 'ok';
  const authRuntime = createStubAuthRuntime(async () => {
    if (authMode === 'sdk_throws_with_secret') {
      throw new Error('SDK upstream failed for Authorization: Bearer TOP_SECRET_BEARER_512_TOKEN');
    }
    return {
      zuid: '999002',
      user_id: '136967000000099002',
      email_id: 'bigint512@vigorcore.lat',
      first_name: 'Carlos',
      last_name: 'Vigor',
      is_confirmed: true,
      status: 'ACTIVE',
    };
  });

  const authGuard = new CleanSlateAuthGuard(authRuntime, adapter, tokenMgr);
  const httpPolicy = new HttpSecurityPolicy({
    allowedOrigins: ['https://app.vigorcore.lat'],
    corsMode: 'platform_managed',
    requireOriginOnMutations: true,
    enforceFetchMetadata: true,
    requireCsrfHeaderOnMutations: true,
    enforceSignedCsrfTokens: true,
  });
  const dispatcher = new CleanSlateApiDispatcher(
    authGuard,
    new AthleteDataService(adapter),
    new AdminGovernanceService(adapter, authRuntime),
    httpPolicy
  );

  const capturedConsoleErrors: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    capturedConsoleErrors.push(args.map(a => String(a)).join(' '));
  };

  const app = createVigorCoreExpressApp({
    dispatcher,
    httpPolicy,
  });
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const apiUrl = `http://127.0.0.1:${port}`;

  try {
    // A. User not registered -> 403 USER_PROFILE_NOT_REGISTERED (never 500)
    const rUnreg = await fetch(`${apiUrl}/api/v1/auth/session/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rUnreg.status, 403);
    assert.equal(((await rUnreg.json()) as { error?: string }).error, 'USER_PROFILE_NOT_REGISTERED');

    // B. Users item with BigInt(2) sessionEpoch (simulating @zcatalyst/nosql unmarshaller) -> 200 OK
    await adapter.insertItem('Users', {
      ...buildSeededUser({ uid: '136967000000099002', email: 'bigint512@vigorcore.lat' }),
      sessionEpoch: BigInt(2) as unknown as number,
      roleVersion: '3' as unknown as number,
    });
    const rOk = await fetch(`${apiUrl}/api/v1/auth/session/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rOk.status, 200);
    const okJson = (await rOk.json()) as {
      success: boolean;
      actor: { sessionEpoch: number; roleVersion: number };
      csrfToken: string;
    };
    assert.equal(okJson.success, true);
    assert.equal(okJson.actor.sessionEpoch, 2);
    assert.equal(okJson.actor.roleVersion, 3);
    assert.ok(rOk.headers.get('set-cookie')?.includes('__Host-vigor_session='));
    assert.equal(rOk.headers.get('access-control-allow-origin'), null);

    // C. Corrupt Users record (invalid role) -> 403 USER_PROFILE_INVALID (never 500)
    await adapter.updateItem(
      'Users',
      { pk: KeyBuilders.userPk('136967000000099002') },
      { role: 'corrupted_role' as unknown as 'athlete' }
    );
    const rCorrupt = await fetch(`${apiUrl}/api/v1/auth/session/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rCorrupt.status, 403);
    assert.equal(((await rCorrupt.json()) as { error?: string }).error, 'USER_PROFILE_INVALID');

    // D. Restore valid user, fail SystemControl insertItem -> 503 DATA_STORE_UNAVAILABLE (never 500)
    await adapter.updateItem(
      'Users',
      { pk: KeyBuilders.userPk('136967000000099002') },
      { role: 'athlete' }
    );
    const origInsert = adapter.insertItem.bind(adapter);
    adapter.insertItem = async (table, item, cond) => {
      if (table === 'SystemControl') {
        throw Object.assign(new Error('BaaS SystemControl write error Authorization: Bearer SECRET_INSERT_LEAK'), {
          statusCode: 500,
          code: 'NO_SUCH_TABLE',
        });
      }
      return origInsert(table, item, cond);
    };
    const rDbFail = await fetch(`${apiUrl}/api/v1/auth/session/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rDbFail.status, 503);
    const dbFailText = await rDbFail.text();
    assert.equal((JSON.parse(dbFailText) as { error?: string }).error, 'DATA_STORE_UNAVAILABLE');
    assert.equal(dbFailText.includes('SECRET_INSERT_LEAK'), false);
    assert.equal(dbFailText.includes('TOP_SECRET_BEARER_512_TOKEN'), false);

    // E. Bootstrap endpoint fails cleanly with 503 on Data Store outage (never 500)
    adapter.fetchItem = async () => {
      throw new Error('Simulated BaaS 502 outage');
    };
    const rBootFail = await fetch(`${apiUrl}/api/v1/auth/session/bootstrap-profile`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rBootFail.status, 503);
    assert.equal(((await rBootFail.json()) as { error?: string }).error, 'DATA_STORE_UNAVAILABLE');

    // F. Catalyst SDK verification failure -> 401 AUTH_SESSION_INVALID + redacted logs
    authMode = 'sdk_throws_with_secret';
    const rSdkFail = await fetch(`${apiUrl}/api/v1/auth/session/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.vigorcore.lat',
        'X-Vigor-Requested-With': 'fetch',
        Authorization: 'Bearer TOP_SECRET_BEARER_512_TOKEN',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rSdkFail.status, 401);
    const sdkFailText = await rSdkFail.text();
    assert.equal((JSON.parse(sdkFailText) as { error?: string }).error, 'AUTH_SESSION_INVALID');
    assert.equal(sdkFailText.includes('TOP_SECRET_BEARER_512_TOKEN'), false);

    const allLogs = capturedConsoleErrors.join('\n');
    assert.ok(allLogs.includes('VIGORCORE_AUTH_DATA_STORE_FAILURE'));
    assert.equal(allLogs.includes('SECRET_INSERT_LEAK'), false);
    assert.equal(allLogs.includes('TOP_SECRET_BEARER_512_TOKEN'), false);
  } finally {
    console.error = origConsoleError;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('Phase 5.12 [LOCAL_VERIFIED / PASS-UNIT] CatalystLiveNoSQLAdapter transparently falls back to numeric table/index IDs and consistent_read=false on GSI', async () => {
  const tableCalls: string[] = [];
  const indexCalls: Array<{ tableId: string; indexId: string; consistentRead?: boolean }> = [];
  const seededUser = buildSeededUser({ uid: '136967000000099003', email: 'fallback@vigorcore.lat' });

  const rawMockNoSqlClient = {
    async getAllTable() {
      return [
        {
          toJSON: () => ({
            id: '136967000000065001',
            name: 'Users',
            global_index: [{ id: '136967000000065099', name: 'GSI_Email' }],
          }),
        },
      ];
    },
    table(tableIdOrName: string) {
      tableCalls.push(tableIdOrName);
      return {
        async fetchItem() {
          if (tableIdOrName === 'Users') {
            const err = Object.assign(new Error('Table Users does not exist (NO_SUCH_TABLE)'), {
              statusCode: 404,
              code: 'NO_SUCH_TABLE',
            });
            throw err;
          }
          return { size: 1, get: [{ status: 'Success', item: { to: () => seededUser } }] };
        },
        async insertItems() {
          return { size: 1, create: [] };
        },
        async updateItems() {
          return { size: 0, update: [] };
        },
        async deleteItems() {
          return { size: 0, delete: [] };
        },
        async queryTable() {
          return { size: 0, get: [] };
        },
        async queryIndex(indexId: string, payload: { consistent_read?: boolean }) {
          indexCalls.push({
            tableId: tableIdOrName,
            indexId,
            consistentRead: payload.consistent_read,
          });
          if (tableIdOrName === 'Users') {
            throw Object.assign(new Error('Table not found'), { statusCode: 404, code: 'NO_SUCH_TABLE' });
          }
          if (payload.consistent_read === true) {
            throw Object.assign(new Error('consistent_read is not supported on Global Secondary Index'), {
              statusCode: 400,
              code: 'INVALID_INPUT',
            });
          }
          return { size: 1, get: [{ status: 'Success', item: { to: () => seededUser } }] };
        },
      };
    },
  };
  Object.setPrototypeOf(rawMockNoSqlClient, NoSQL.prototype);

  const providers = createTableProviders(rawMockNoSqlClient as unknown as NoSQL);
  assert.ok(providers.adapter instanceof CatalystLiveNoSQLAdapter);

  // 1. fetchItem tries logical 'Users', catches 404 NO_SUCH_TABLE, discovers '136967000000065001' via getAllTable(), succeeds
  const fetched = await providers.adapter.fetchItem<UserAccountItem>('Users', { pk: seededUser.pk });
  assert.equal(fetched?.uid, seededUser.uid);
  assert.deepEqual(tableCalls.slice(0, 2), ['Users', '136967000000065001']);

  // 2. Subsequent queryIndex already resolves numeric table ID & GSI index ID, and retries consistent_read:false when GSI rejects consistent_read:true
  const qRes = await providers.adapter.queryIndex<UserAccountItem>('Users', {
    indexName: 'GSI_Email',
    partitionKeyValue: 'fallback@vigorcore.lat',
    consistent_read: true,
  });
  assert.equal(qRes.items.length, 1);
  assert.equal(qRes.items[0].uid, seededUser.uid);
  assert.deepEqual(indexCalls, [
    { tableId: '136967000000065001', indexId: '136967000000065099', consistentRead: true },
    { tableId: '136967000000065001', indexId: '136967000000065099', consistentRead: false },
  ]);
});
