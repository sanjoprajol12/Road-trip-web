import { createDocument } from 'zod-openapi';
import type { ApiRegistry } from '../../http/api.js';

// Generated from the same schemas the routes validate with, so it cannot drift from them (TD-12).
export function buildOpenApi(api: ApiRegistry) {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'My Ride Nepal API',
      version: '1.0.0',
      description:
        'REST API for the public website and the staff portal. Errors: { error: { code, message, fields?, requestId } }.',
    },
    paths: api.openApiPaths(),
  });
}
