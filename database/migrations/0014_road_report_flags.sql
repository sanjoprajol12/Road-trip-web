CREATE TABLE "road_report_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"rider_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "road_report_flags" ADD CONSTRAINT "road_report_flags_report_id_road_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."road_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "road_report_flags" ADD CONSTRAINT "road_report_flags_rider_id_users_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_flag_per_rider" ON "road_report_flags" USING btree ("report_id","rider_id");--> statement-breakpoint
CREATE INDEX "flags_open" ON "road_report_flags" USING btree ("resolved_at","report_id");