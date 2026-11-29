-- audit_logs is append-only (H7, SECURITY_ARCHITECTURE §7).
-- 1. The app role may insert and read, nothing else (overrides the default privileges for this table).
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM mrn_app;
--> statement-breakpoint
-- 2. A trigger refuses UPDATE and DELETE for every role, including the owner, so a mistaken grant or a
--    manual session cannot rewrite history. A future redaction function (Q-04) must be designed explicitly.
CREATE FUNCTION audit_logs_refuse_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_refuse_change();
--> statement-breakpoint
-- TRUNCATE does not fire row triggers; a statement trigger covers it.
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_refuse_change();
