import type { Database } from './database/client.js';
import { ApiRegistry } from './http/api.js';
import { registerHealth } from './modules/health/health.routes.js';

// The one place where modules add their routes.
export function buildApi(database: Database): ApiRegistry {
  const api = new ApiRegistry();
  registerHealth(api, database);
  return api;
}
