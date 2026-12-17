import { registerDestinations } from './modules/destinations/destinations.routes.js';
import { registerClaims } from './modules/verification/claims.routes.js';
import { registerMedia } from './modules/media/media.routes.js';
import type { AppContext } from './context.js';
import { ApiRegistry } from './http/api.js';
import { registerAccountAdmin } from './modules/admin/accounts.routes.js';
import { registerRoleAdmin } from './modules/admin/roles.routes.js';
import { registerRiderAuth } from './modules/auth/rider.routes.js';
import { registerStaffAuth } from './modules/auth/staff-auth.routes.js';
import { registerSettings } from './modules/settings/settings.routes.js';
import { registerHealth } from './modules/health/health.routes.js';

// The one place where modules add their routes.
export function buildApi(ctx: AppContext): ApiRegistry {
  const api = new ApiRegistry();
  registerHealth(api, ctx.database);
  registerRiderAuth(api, ctx);
  registerStaffAuth(api, ctx);
  registerAccountAdmin(api, ctx);
  registerRoleAdmin(api, ctx);
  registerSettings(api, ctx);
  registerDestinations(api, ctx);
  registerClaims(api, ctx);
  registerMedia(api, ctx);
  return api;
}
