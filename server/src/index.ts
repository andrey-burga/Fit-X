/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Standard Render Express Server Entrypoint
 * Initializes Neon PostgreSQL schema on boot (when `DATABASE_URL` is configured)
 * and serves `/health`, `/api/v1/health`, and all 53 `/api/v1/*` routes.
 */

import http from 'node:http';
import {
  catalystAdvancedIoEntry,
  getOrInitializeAdvancedIoRuntime,
} from './server/catalystEntry.js';
import { ROUTE_DEFINITIONS } from './routes/apiRouterSchema.js';
import { checkDbHealth, closePool, isDatabaseConfigured } from './db/neonPool.js';
import { ensureDatabaseSchema } from './db/schema.js';

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

if (!process.env.VIGOR_ALLOWED_ORIGINS && (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN)) {
  process.env.VIGOR_ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN;
}

const server = http.createServer(async (req, res) => {
  const pathOnly = (req.url || '/').split('?')[0];
  if (req.method === 'GET' && (pathOnly === '/health' || pathOnly === '/api/v1/health')) {
    try {
      getOrInitializeAdvancedIoRuntime(process.env);
    } catch {
      const dbConfigured = isDatabaseConfigured();
      const dbConnected = dbConfigured ? await checkDbHealth() : false;
      const isHealthy = !dbConfigured || dbConnected;
      res.statusCode = isHealthy ? 200 : 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          success: isHealthy,
          service: 'vigorcore-server',
          routeCount: ROUTE_DEFINITIONS.length,
          status: isHealthy ? 'ok' : 'degraded',
          database: {
            configured: dbConfigured,
            connected: dbConnected,
          },
          configured: false,
        })
      );
      return;
    }
  }
  catalystAdvancedIoEntry(req, res);
});

async function startServer(): Promise<void> {
  if (isDatabaseConfigured()) {
    try {
      await ensureDatabaseSchema();
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'VIGORCORE_NEON_SCHEMA_BOOT_ERROR',
          message: err instanceof Error ? err.message : 'Failed to initialize PostgreSQL schema',
        })
      );
    }
  }

  server.listen(PORT, HOST, () => {
    console.log(
      JSON.stringify({
        event: 'VIGORCORE_SERVER_LISTENING',
        host: HOST,
        port: PORT,
        routeCount: ROUTE_DEFINITIONS.length,
        databaseConfigured: isDatabaseConfigured(),
      })
    );
  });
}

void startServer();

const shutdown = (signal: string) => {
  console.log(JSON.stringify({ event: 'VIGORCORE_SERVER_SHUTDOWN', signal }));
  server.close(() => {
    void closePool()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
