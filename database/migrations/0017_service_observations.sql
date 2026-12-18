CREATE TABLE "service_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid,
	"service_name" text NOT NULL,
	"author_id" uuid NOT NULL,
	"observed" text NOT NULL,
	"note" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "service_observations" ADD CONSTRAINT "service_observations_service_id_service_points_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service_points"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_observations" ADD CONSTRAINT "service_observations_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_observations_public" ON "service_observations" USING btree ("service_id","status","observed");--> statement-breakpoint
CREATE INDEX "service_observations_owner" ON "service_observations" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE INDEX "service_observations_pending" ON "service_observations" USING btree ("status","created_at");