CREATE TABLE "media_availability" (
	"media_id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "media_availability_source_check" CHECK ("media_availability"."source" IN ('tmdb', 'anilist', 'music'))
);
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "content_rating" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "explicit" boolean;--> statement-breakpoint
ALTER TABLE "media_availability" ADD CONSTRAINT "media_availability_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_availability_expires_idx" ON "media_availability" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "media_language_idx" ON "media" USING btree ("original_language","kind") WHERE "media"."parent_id" IS NULL AND "media"."original_language" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "media_content_rating_idx" ON "media" USING btree ("content_rating","kind") WHERE "media"."content_rating" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "media_explicit_idx" ON "media" USING btree ("explicit","kind") WHERE "media"."explicit" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_content_rating_check" CHECK ("media"."content_rating" IN ('G', 'PG', 'PG-13', 'R', 'NC-17', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'));