ALTER TABLE "destinations" ADD COLUMN "slug" text NOT NULL;--> statement-breakpoint
ALTER TABLE "destinations" ADD CONSTRAINT "destinations_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "destinations" ADD CONSTRAINT "coordinates_nepal" CHECK ("destinations"."latitude" between 26.3 and 30.5 and "destinations"."longitude" between 80 and 88.3);