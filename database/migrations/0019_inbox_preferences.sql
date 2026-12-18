CREATE TABLE "inbox_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"road_flags" boolean DEFAULT true NOT NULL,
	"service_flags" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbox_preferences" ADD CONSTRAINT "inbox_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;