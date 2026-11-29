-- Runs as mrn_owner (TD-05). Every table and sequence mrn_owner creates in "public" from now on is
-- usable by the app role for DML only. Nothing grants DDL to mrn_app.
ALTER DEFAULT PRIVILEGES FOR ROLE mrn_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mrn_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE mrn_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO mrn_app;
--> statement-breakpoint
-- Functions are executable by PUBLIC by default; each function is granted explicitly instead.
ALTER DEFAULT PRIVILEGES FOR ROLE mrn_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
