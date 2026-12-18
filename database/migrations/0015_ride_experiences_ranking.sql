CREATE TABLE "route_ranking_versions" (
	"version" integer PRIMARY KEY NOT NULL,
	"weights" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "interests" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "seasons" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "road_reports" ADD COLUMN "experience" jsonb;