import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Database } from './database/client.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { apiRateLimit, guestIdentity, originCheck } from './middleware/security.js';
import { buildOpenApi } from './modules/docs/openapi.js';
import { buildApi } from './routes.js';

export interface AppOptions {
  database: Database;
  logger: Logger;
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  /** Serve /api/docs/openapi.json (non-production only). */
  exposeDocs: boolean;
}

export function createApp(options: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  // Requests arrive through the web apps' reverse proxy (TD-10).
  app.set('trust proxy', 'loopback');

  app.use(
    pinoHttp({
      logger: options.logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    }),
  );
  // The API serves JSON only, so the strictest CSP applies (TD-20).
  app.use(
    helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }),
  );
  app.use('/api', apiRateLimit(options.rateLimitPerMinute));
  app.use(express.json({ limit: '100kb' }));
  app.use(originCheck(options.allowedOrigins));
  app.use(guestIdentity);

  const api = buildApi(options.database);
  if (options.exposeDocs) {
    const document = buildOpenApi(api);
    // Not a product route: development documentation only, so it is not part of the registry.
    app.get('/api/docs/openapi.json', (_req, res) => {
      res.json(document);
    });
  }
  app.use(api.express());

  app.use(notFound);
  app.use(errorHandler);
  return Object.assign(app, { api });
}
