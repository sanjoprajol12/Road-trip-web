// The permission registry (SECURITY_ARCHITECTURE §3.3). A staff route must name one of these keys;
// the route registry refuses any other string at startup. Keys are added here first, then used.
export const PERMISSIONS = [
  'overview.view',
  'users.view',
  'users.emails.view',
  'users.invite',
  'users.activate',
  'users.suspend',
  'users.password_reset',
  'users.sessions.revoke',
  'users.roles.manage',
  'users.manage_staff',
  'users.deletions.view',
  'roles.manage',
  'audit.view',
  'verification.view',
  'verification.decide',
  'verification.decide_sensitive',
  'content.destinations.manage',
  'content.routes.manage',
  'content.services.manage',
  'places.manage',
  'places.publish',
  'places.review',
  'contributions.moderate',
  'moderation.evidence.view',
  'events.view',
  'events.cancel',
  'guides.manage',
  'guides.publish',
  'media.manage',
  'cms.home.edit',
  'cms.home.publish',
  'cms.pages.manage',
  'cms.faqs.manage',
  'cms.blog.manage',
  'cms.team.manage',
  'cms.promotions.manage',
  'cms.menus.manage',
  'cms.notices.manage',
  'cms.content.publish',
  'contact.view',
  'contact.manage',
  'settings.general.manage',
  'settings.branding.manage',
  'settings.social.manage',
  'settings.seo.manage',
  'settings.footer.manage',
  'settings.mail.manage',
  'settings.storage.manage',
  'settings.maps.manage',
  'settings.security.manage',
  'settings.trust.manage',
  'settings.registration.manage',
  'settings.maintenance.manage',
  'system.cache.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const known = new Set<string>(PERMISSIONS);
export const isPermission = (key: string): key is Permission => known.has(key);

// The modules of SECURITY_ARCHITECTURE §3.3, in that order: how GET /admin/permissions groups the keys for the
// role editor (S1.3a). Module names are stable ids; their labels live in the staff portal's text catalogue.
// Every key belongs to exactly one module (tests/route-registry.test.ts checks it).
export const PERMISSION_MODULES = [
  'overview',
  'users',
  'roles',
  'audit',
  'verification',
  'content',
  'places',
  'contributions',
  'events',
  'guides',
  'media',
  'cms',
  'contact',
  'settings',
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number];

// Keys whose first segment is not their module's id.
const MODULE_EXCEPTIONS: Partial<Record<Permission, PermissionModule>> = {
  'moderation.evidence.view': 'contributions',
  'system.cache.manage': 'settings',
};

export const moduleOf = (key: Permission): PermissionModule =>
  MODULE_EXCEPTIONS[key] ?? (key.split('.')[0] as PermissionModule);
