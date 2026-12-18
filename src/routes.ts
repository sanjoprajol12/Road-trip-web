import { registerServiceNotes } from './modules/community/service-notes.routes.js';
import { registerPreferences } from './modules/roads/preferences.routes.js';
import { registerPhotos } from './modules/community/photos.js';
import { registerOverview } from './modules/admin/overview.routes.js';
import { registerPrivacy } from './modules/privacy/privacy.routes.js';
import { registerContent } from './modules/content/content.routes.js';
import { registerEvents } from './modules/events/events.routes.js';
import { registerPlaces } from './modules/places/places.routes.js';
import { registerTrips } from './modules/trips/trips.routes.js';
import { registerCommunity } from './modules/community/community.routes.js';
import { registerRoads } from './modules/roads/roads.routes.js';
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
  registerOverview(api, ctx);
  registerRoleAdmin(api, ctx);
  registerSettings(api, ctx);
  registerPrivacy(api, ctx);
  registerContent(api, ctx);
  registerEvents(api, ctx);
  registerPlaces(api, ctx);
  registerTrips(api, ctx);
  registerCommunity(api, ctx);
  registerServiceNotes(api, ctx);
  registerPhotos(api, ctx);
  registerRoads(api, ctx);
  registerPreferences(api, ctx);
  registerDestinations(api, ctx);
  registerClaims(api, ctx);
  registerMedia(api, ctx);
  return api;
}
