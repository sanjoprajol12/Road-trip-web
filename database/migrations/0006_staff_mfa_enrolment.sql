ALTER TABLE "login_events" DROP CONSTRAINT "login_events_outcome";--> statement-breakpoint
ALTER TABLE "staff_tokens" DROP CONSTRAINT "staff_tokens_purpose";--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD COLUMN "purpose" text DEFAULT 'sign_in' NOT NULL;--> statement-breakpoint
ALTER TABLE "login_events" ADD CONSTRAINT "login_events_outcome" CHECK ("login_events"."outcome" in ('success', 'bad_credentials', 'account_inactive', 'mfa_success', 'mfa_failed', 'enrolment_required'));--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_purpose" CHECK ("staff_sessions"."purpose" in ('sign_in', 'enrol'));--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_enrol_unverified" CHECK ("staff_sessions"."purpose" = 'sign_in' or "staff_sessions"."mfa_verified_at" is null);--> statement-breakpoint
ALTER TABLE "staff_tokens" ADD CONSTRAINT "staff_tokens_purpose" CHECK ("staff_tokens"."purpose" in ('password_reset', 'mfa_enrol'));