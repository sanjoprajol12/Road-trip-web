import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { AppError } from '../common/errors.js';
import { staffCan } from '../common/authz/identity.js';
import { isPermission, type Permission } from '../common/authz/permissions.js';

// Every API route is declared here, never directly on Express (API_DESIGN §2, G15). One declaration gives:
// the access guard, request validation, response filtering through its schema, and its OpenAPI entry.
// tests/route-registry.test.ts fails if any Express route bypasses this registry.

// `staff-account`: a signed-in staff member acting on their own sign-in (MFA step, logout, own password),
// valid before the second factor; only under /api/v1/admin/auth/. `staff`: MFA done + the named permission.
export type Access = 'system' | 'public' | 'rider' | 'rider-write' | 'staff-account' | 'staff';
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type AnyObject = z.ZodObject<z.ZodRawShape>;

interface RouteContext<P, Q, B> {
  params: P;
  query: Q;
  body: B;
  req: Request;
  res: Response;
}

export interface RouteDefinition<
  P extends AnyObject,
  Q extends AnyObject,
  B extends z.ZodType,
  R extends z.ZodType,
> {
  method: Method;
  /** Express-style path, e.g. /api/v1/destinations/:slug */
  path: string;
  access: Access;
  /** Required for `staff` routes, refused on every other access class. */
  permission?: Permission;
  /** The password must have been re-entered within the last 10 minutes (SECURITY_ARCHITECTURE §2.5). */
  recentPassword?: boolean;
  /** Runs after the guard and before validation, e.g. a per-route rate limit. */
  before?: RequestHandler[];
  summary: string;
  tag: string;
  params?: P;
  query?: Q;
  body?: B;
  multipart?: boolean;
  /** The success body. Its schema strips any field it does not list before sending (no accidental leaks). */
  response?: { status?: number; description: string; schema: R };
  /** Return the body (validated against `response.schema`), or write to `res` yourself and return nothing. */
  handler: (
    ctx: RouteContext<z.infer<P>, z.infer<Q>, z.infer<B>>,
  ) => Promise<z.input<R> | void> | z.input<R> | void;
}

// The stored form only needs the properties the registry reads, so no `any` is required.
interface StoredRoute {
  method: Method;
  path: string;
  access: Access;
  permission?: Permission;
  recentPassword?: boolean;
  before?: RequestHandler[];
  summary: string;
  tag: string;
  params?: AnyObject;
  query?: AnyObject;
  body?: z.ZodType;
  multipart?: boolean;
  response?: { status?: number; description: string; schema: z.ZodType };
}

const ADMIN_PREFIX = '/api/v1/admin/';
const ADMIN_AUTH_PREFIX = '/api/v1/admin/auth/';
const RECENT_PASSWORD_MS = 10 * 60_000;

function checkClassification(def: StoredRoute) {
  const where = `${def.method.toUpperCase()} ${def.path}`;
  const isAdminPath = def.path.startsWith(ADMIN_PREFIX);
  if (def.access === 'staff') {
    if (!isAdminPath) throw new Error(`${where}: staff routes live under ${ADMIN_PREFIX}`);
    if (!def.permission || !isPermission(def.permission))
      throw new Error(`${where}: staff routes must name a registry permission`);
  } else {
    if (def.permission) throw new Error(`${where}: only staff routes take a permission`);
    const staffAuth = def.path.startsWith(ADMIN_AUTH_PREFIX);
    if (def.access === 'staff-account' && !staffAuth)
      throw new Error(`${where}: staff-account routes live under ${ADMIN_AUTH_PREFIX}`);
    // Only staff sign-in routes (public or staff-account) may live under /admin without a permission.
    if (isAdminPath && !(staffAuth && (def.access === 'public' || def.access === 'staff-account')))
      throw new Error(`${where}: only staff routes may live under ${ADMIN_PREFIX}`);
  }
  if (def.access !== 'system' && !def.path.startsWith('/api/v1/'))
    throw new Error(`${where}: API routes live under /api/v1/`);
}

function guard(def: StoredRoute): RequestHandler | undefined {
  switch (def.access) {
    case 'system':
    case 'public':
      return undefined;
    case 'rider':
      return (req, _res, next) =>
        next(
          req.identity.kind === 'rider' ? undefined : new AppError(401, 'unauthenticated', 'Please sign in.'),
        );
    case 'rider-write':
      return (req, _res, next) => {
        const id = req.identity;
        if (id.kind !== 'rider') return next(new AppError(401, 'unauthenticated', 'Please sign in.'));
        if (!id.emailVerified && !id.emailCheckWaived)
          return next(new AppError(403, 'email_unconfirmed', 'Please confirm your email address first.'));
        if (!id.active)
          return next(new AppError(403, 'account_suspended', 'This account cannot make changes.'));
        next();
      };
    case 'staff-account':
      return (req, _res, next) =>
        next(
          req.identity.kind === 'staff'
            ? undefined
            : new AppError(401, 'unauthenticated', 'Please sign in to the staff portal.'),
        );
    case 'staff':
      return (req, _res, next) => {
        if (req.identity.kind !== 'staff')
          return next(new AppError(401, 'unauthenticated', 'Please sign in to the staff portal.'));
        if (!req.identity.mfaVerified)
          return next(new AppError(401, 'mfa_required', 'Please complete two-step verification.'));
        if (!staffCan(req.identity, def.permission!))
          return next(new AppError(403, 'forbidden', 'You do not have permission to do this.'));
        next();
      };
  }
}

function fieldErrors(error: z.ZodError, prefix?: string): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = [prefix, ...issue.path.map(String)].filter(Boolean).join('.') || '_';
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}

function parse<T extends z.ZodType>(
  schema: T | undefined,
  value: unknown,
  prefix?: string,
): z.infer<T> | undefined {
  if (!schema) return undefined;
  const result = schema.safeParse(value);
  if (!result.success)
    throw new AppError(
      400,
      'validation_failed',
      'Some fields need attention.',
      fieldErrors(result.error, prefix),
    );
  return result.data;
}

export class ApiRegistry {
  readonly routes: StoredRoute[] = [];
  private readonly router = Router();

  route<P extends AnyObject, Q extends AnyObject, B extends z.ZodType, R extends z.ZodType>(
    def: RouteDefinition<P, Q, B, R>,
  ): void {
    const stored = def as unknown as StoredRoute;
    checkClassification(stored);
    if (this.routes.some((r) => r.method === def.method && r.path === def.path))
      throw new Error(`${def.method.toUpperCase()} ${def.path}: declared twice`);
    this.routes.push(stored);

    const handler: RequestHandler = async (req, res) => {
      const params = parse(def.params, req.params, 'params');
      // Unknown query parameters are rejected (API_DESIGN §3), so a typo fails loudly.
      const query = parse(def.query?.strict() ?? z.strictObject({}), req.query, 'query');
      const body = parse(def.body, req.body);
      const result = await def.handler({
        params: params as z.infer<P>,
        query: query as z.infer<Q>,
        body: body as z.infer<B>,
        req,
        res,
      });
      if (res.headersSent || result === undefined) return;
      const out = def.response ? def.response.schema.parse(result) : result;
      res.status(def.response?.status ?? 200).json(out);
    };
    const recent: RequestHandler | undefined = def.recentPassword
      ? (req, _res, next) => {
          const at = req.auth?.confirmedAt?.getTime() ?? 0;
          next(
            Date.now() - at <= RECENT_PASSWORD_MS
              ? undefined
              : new AppError(403, 'password_confirmation_required', 'Please confirm your password first.'),
          );
        }
      : undefined;
    const chain = [guard(stored), recent, ...(def.before ?? []), handler].filter(
      (h): h is RequestHandler => h !== undefined,
    );
    this.router[def.method](def.path, ...chain);
  }

  /** The Express router holding every declared route. */
  express(): Router {
    return this.router;
  }

  /** OpenAPI `paths` for every route except `system` ones (TD-12). */
  openApiPaths(): ZodOpenApiPathsObject {
    const paths: ZodOpenApiPathsObject = {};
    for (const r of this.routes) {
      if (r.access === 'system' && !r.path.startsWith('/api/v1/')) continue;
      const path = r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      const responses: Record<string, unknown> = {
        [String(r.response?.status ?? 200)]: {
          description: r.response?.description ?? 'Success',
          ...(r.response && { content: { 'application/json': { schema: r.response.schema } } }),
        },
      };
      if (r.access !== 'public' && r.access !== 'system') responses['401'] = { description: 'Not signed in' };
      if (r.access === 'staff' || r.access === 'rider-write' || r.recentPassword)
        responses['403'] = { description: 'Not allowed' };
      if (r.before?.length) responses['429'] = { description: 'Too many attempts' };
      if (r.params || r.query || r.body) responses['400'] = { description: 'Validation failed' };
      (paths[path] ??= {})[r.method] = {
        summary: r.summary,
        tags: [r.tag],
        ...(r.access === 'staff' && { description: `Staff permission: \`${r.permission}\`` }),
        ...((r.params || r.query) && {
          requestParams: { ...(r.params && { path: r.params }), ...(r.query && { query: r.query }) },
        }),
        ...(r.multipart
          ? {
              requestBody: {
                required: true,
                content: {
                  'multipart/form-data': {
                    schema: {
                      type: 'object',
                      required: ['image', 'alt'],
                      properties: {
                        image: { type: 'string', format: 'binary' },
                        alt: { type: 'string' },
                        credit: { type: 'string' },
                      },
                    },
                  },
                },
              },
            }
          : r.body && { requestBody: { content: { 'application/json': { schema: r.body } } } }),
        responses,
      } as never;
    }
    return paths;
  }
}
