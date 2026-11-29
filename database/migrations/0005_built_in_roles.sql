-- Built-in roles (SECURITY_ARCHITECTURE §3.4). `admin` holds every permission in code, so it has no rows.
INSERT INTO roles (slug, name, is_system) VALUES ('admin', 'Administrator', true), ('moderator', 'Moderator', true);
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_key)
SELECT r.id, p.key FROM roles r CROSS JOIN (VALUES
  ('overview.view'), ('users.view'), ('users.suspend'), ('verification.view'), ('verification.decide'),
  ('contributions.moderate'), ('places.review'), ('content.destinations.manage'), ('content.routes.manage'),
  ('content.services.manage'), ('guides.manage'), ('events.view'), ('events.cancel'), ('media.manage')
) AS p(key)
WHERE r.slug = 'moderator';
