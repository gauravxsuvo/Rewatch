CREATE TABLE "catalog_merges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"entity" text NOT NULL,
	"from_id" uuid NOT NULL,
	"into_id" uuid NOT NULL,
	"from_title" text NOT NULL,
	"into_title" text NOT NULL,
	"actor_id" uuid,
	"note" text,
	"moved" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_merges_entity_check" CHECK ("catalog_merges"."entity" IN ('media', 'person')),
	CONSTRAINT "catalog_merges_distinct_check" CHECK ("catalog_merges"."from_id" <> "catalog_merges"."into_id")
);
--> statement-breakpoint
CREATE TABLE "catalog_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"media_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "catalog_requests_provider_check" CHECK ("catalog_requests"."provider" IN ('fixture', 'tmdb', 'anilist', 'musicbrainz')),
	CONSTRAINT "catalog_requests_kind_check" CHECK ("catalog_requests"."kind" IN ('film', 'series', 'album')),
	CONSTRAINT "catalog_requests_status_check" CHECK ("catalog_requests"."status" IN ('queued', 'imported', 'skipped', 'failed')),
	CONSTRAINT "catalog_requests_finished_check" CHECK (("catalog_requests"."status" = 'queued') = ("catalog_requests"."finished_at" IS NULL)),
	CONSTRAINT "catalog_requests_media_check" CHECK ("catalog_requests"."media_id" IS NULL OR "catalog_requests"."status" = 'imported'),
	CONSTRAINT "catalog_requests_external_id_check" CHECK (char_length("catalog_requests"."external_id") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', immutable_unaccent(coalesce(title, ''))), 'A') || setweight(to_tsvector('simple', immutable_unaccent(coalesce(description, ''))), 'B')) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', immutable_unaccent(body))) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "popularity_score" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "acclaim_score" double precision DEFAULT 70 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "gem_score" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "trending_score" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "scored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_merges" ADD CONSTRAINT "catalog_merges_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_requests" ADD CONSTRAINT "catalog_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_requests" ADD CONSTRAINT "catalog_requests_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_merges_created_idx" ON "catalog_merges" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "catalog_merges_from_idx" ON "catalog_merges" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "catalog_merges_into_idx" ON "catalog_merges" USING btree ("into_id");--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_requests_open_key" ON "catalog_requests" USING btree ("user_id","provider","kind","external_id") WHERE "catalog_requests"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "catalog_requests_thing_idx" ON "catalog_requests" USING btree ("provider","kind","external_id") WHERE "catalog_requests"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "catalog_requests_user_idx" ON "catalog_requests" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "catalog_requests_open_idx" ON "catalog_requests" USING btree ("created_at") WHERE "catalog_requests"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "catalog_requests_created_idx" ON "catalog_requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "users_username_prefix_idx" ON "users" USING btree ("username" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "users_username_trgm_idx" ON "users" USING gin ("username" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "lists_search_vector_idx" ON "lists" USING gin ("search_vector") WHERE "lists"."visibility" = 'public' AND "lists"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "lists_title_trgm_idx" ON "lists" USING gin (immutable_unaccent(lower("title")) gin_trgm_ops) WHERE "lists"."visibility" = 'public' AND "lists"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "lists_popular_idx" ON "lists" USING btree ("like_count" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "lists"."visibility" = 'public' AND "lists"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "reviews_search_vector_idx" ON "reviews" USING gin ("search_vector") WHERE "reviews"."deleted_at" IS NULL AND "reviews"."moderation_state" = 'visible' AND NOT "reviews"."contains_spoilers";--> statement-breakpoint
CREATE INDEX "reviews_published_idx" ON "reviews" USING btree ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "reviews"."deleted_at" IS NULL AND "reviews"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "user_profiles_display_name_prefix_idx" ON "user_profiles" USING btree (immutable_unaccent(lower("display_name")) text_pattern_ops);--> statement-breakpoint
CREATE INDEX "user_profiles_display_name_trgm_idx" ON "user_profiles" USING gin (immutable_unaccent(lower("display_name")) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "backlog_items_added_at_idx" ON "backlog_items" USING btree ("added_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "diary_entries_created_idx" ON "diary_entries" USING btree ("created_at" DESC NULLS LAST) WHERE "diary_entries"."source" <> 'import';--> statement-breakpoint
CREATE INDEX "media_stats_popularity_idx" ON "media_stats" USING btree ("popularity_score" DESC NULLS LAST,"media_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_stats_acclaim_idx" ON "media_stats" USING btree ("acclaim_score" DESC NULLS LAST,"media_id" DESC NULLS LAST) WHERE "media_stats"."rating_count" >= 3;--> statement-breakpoint
CREATE INDEX "media_stats_gem_idx" ON "media_stats" USING btree ("gem_score" DESC NULLS LAST,"media_id" DESC NULLS LAST) WHERE "media_stats"."rating_count" >= 3 AND "media_stats"."acclaim_score" >= 70;--> statement-breakpoint
CREATE INDEX "media_stats_trending_idx" ON "media_stats" USING btree ("trending_score" DESC NULLS LAST,"media_id" DESC NULLS LAST) WHERE "media_stats"."trending_score" > 0;--> statement-breakpoint
CREATE INDEX "user_media_rated_at_idx" ON "user_media" USING btree ("rated_at" DESC NULLS LAST) WHERE "user_media"."rating" IS NOT NULL;--> statement-breakpoint
-- Every top-level work has a stats row from the moment it exists, so Browse and Explore can order
-- by score with an inner join. (Seasons, episodes and tracks get theirs when somebody tracks them.)
CREATE FUNCTION media_stats_for_new_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO media_stats (media_id) VALUES (NEW.id) ON CONFLICT (media_id) DO NOTHING;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER "media_stats_for_new_work" AFTER INSERT ON "media" FOR EACH ROW WHEN (NEW.parent_id IS NULL) EXECUTE FUNCTION media_stats_for_new_work();--> statement-breakpoint
INSERT INTO media_stats (media_id) SELECT id FROM media WHERE parent_id IS NULL ON CONFLICT (media_id) DO NOTHING;--> statement-breakpoint
-- The scores of what already exists (the formulas are the `discovery.scores` job's, ADR-046).
UPDATE media_stats SET
  popularity_score = rating_count * 2 + completed_count * 3 + in_progress_count * 2
    + backlog_count + like_count + review_count * 4,
  acclaim_score = (rating_sum + 560)::float8 / (rating_count + 8),
  gem_score = ((rating_sum + 560)::float8 / (rating_count + 8))
    - 8 * ln(1 + rating_count * 2 + completed_count * 3 + in_progress_count * 2
      + backlog_count + like_count + review_count * 4),
  scored_at = now();
