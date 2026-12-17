CREATE TABLE "routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"difficulty" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"season" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "routes_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "route_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"route_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"origin" uuid NOT NULL,
	"end" uuid NOT NULL,
	"km" double precision NOT NULL,
	"minutes" integer,
	"surface" text,
	"track" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"source" text NOT NULL,
	"confirmed" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rider_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"status" text NOT NULL,
	"seen" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "road_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"observed" text NOT NULL,
	"condition" text NOT NULL,
	"note" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "route_segments" ADD CONSTRAINT "route_segments_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_segments" ADD CONSTRAINT "route_segments_origin_destinations_id_fk" FOREIGN KEY ("origin") REFERENCES "public"."destinations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_segments" ADD CONSTRAINT "route_segments_end_destinations_id_fk" FOREIGN KEY ("end") REFERENCES "public"."destinations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_points" ADD CONSTRAINT "service_points_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_notifications" ADD CONSTRAINT "rider_notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "road_reports" ADD CONSTRAINT "road_reports_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "road_reports" ADD CONSTRAINT "road_reports_segment_id_route_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."route_segments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "segment_order" ON "route_segments" USING btree ("route_id","position");--> statement-breakpoint
CREATE INDEX "segment_origin" ON "route_segments" USING btree ("origin");--> statement-breakpoint
CREATE INDEX "segment_end" ON "route_segments" USING btree ("end");--> statement-breakpoint
CREATE INDEX "services_destination" ON "service_points" USING btree ("destination_id");--> statement-breakpoint
CREATE INDEX "notices_user" ON "rider_notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "reports_segment" ON "road_reports" USING btree ("segment_id","status","observed");--> statement-breakpoint
CREATE INDEX "reports_queue" ON "road_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "reports_owner" ON "road_reports" USING btree ("author_id","created_at");