import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { MailMessage } from './common/mail.js';
import {
  DEFAULT_AUTH_LIMITS,
  type AppContext,
  type AuthLimits,
  type RiderEmailVerification,
} from './context.js';
import type { Database } from './database/client.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { apiRateLimit, originCheck } from './middleware/security.js';
import { noBreachCheck, type BreachCheck } from './modules/auth/password.js';
import { csrfCheck, sessionMiddleware } from './modules/auth/sessions.js';
import { buildOpenApi } from './modules/docs/openapi.js';
import { maintenanceGate } from './modules/settings/maintenance.js';
import { buildApi } from './routes.js';

export interface AppOptions {
  database: Database;
  mediaRoot?: string;
  logger: Logger;
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  /** Serve /api/docs/openapi.json (non-production only). */
  exposeDocs: boolean;
  appUrl: string;
  adminUrl: string;
  ipHmacSecret: string;
  rateLimitSecret?: string;
  mfaEncryptionKey: string;
  /** Queues an email for the worker. */
  sendMail: (m: MailMessage) => Promise<unknown>;
  breachCheck?: BreachCheck;
  authLimits?: Partial<AuthLimits>;
  /** Defaults to `required`; loadEnv only allows `local-demo` on a local machine. */
  riderEmailVerification?: RiderEmailVerification;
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
  app.use(
    '/api',
    apiRateLimit(
      options.rateLimitPerMinute,
      options.database.db,
      options.rateLimitSecret ?? options.ipHmacSecret,
    ),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(originCheck(options.allowedOrigins));

  const ctx: AppContext = {
    database: options.database,
    mediaRoot: options.mediaRoot,
    ipSecret: options.ipHmacSecret,
    rateLimitSecret: options.rateLimitSecret,
    mfaKey: options.mfaEncryptionKey,
    appUrl: options.appUrl.replace(/\/$/, ''),
    adminUrl: options.adminUrl.replace(/\/$/, ''),
    // Secure cookies whenever the web apps are served over HTTPS (always in real deployments).
    secureCookies: new URL(options.appUrl).protocol === 'https:',
    sendMail: options.sendMail,
    breachCheck: options.breachCheck ?? noBreachCheck,
    limits: { ...DEFAULT_AUTH_LIMITS, ...options.authLimits },
    riderEmailVerification: options.riderEmailVerification ?? 'required',
  };
  app.use('/api/v1', maintenanceGate(ctx));
  app.use(sessionMiddleware(ctx));
  app.use(csrfCheck);

  const api = buildApi(ctx);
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
