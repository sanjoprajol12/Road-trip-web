CREATE TABLE "service_observation_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"observation_id" uuid NOT NULL,
	"rider_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "service_observation_flags" ADD CONSTRAINT "service_observation_flags_observation_id_service_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."service_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_observation_flags" ADD CONSTRAINT "service_observation_flags_rider_id_users_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_flags_one_open" ON "service_observation_flags" USING btree ("observation_id","rider_id") WHERE "service_observation_flags"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "service_flags_owner" ON "service_observation_flags" USING btree ("rider_id","created_at");