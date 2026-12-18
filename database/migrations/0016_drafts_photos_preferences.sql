CREATE TABLE "road_report_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"alt" text NOT NULL,
	"credit" text NOT NULL,
	"webp" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rider_route_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"preferences" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "road_reports" ADD COLUMN "journey" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "road_report_photos" ADD CONSTRAINT "road_report_photos_report_id_road_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."road_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_route_preferences" ADD CONSTRAINT "rider_route_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photos_by_report" ON "road_report_photos" USING btree ("report_id","created_at");