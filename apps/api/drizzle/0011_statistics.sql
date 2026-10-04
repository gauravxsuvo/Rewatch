CREATE TABLE "user_feature_stats" (
	"user_id" uuid NOT NULL,
	"period" text NOT NULL,
	"feature_type" text NOT NULL,
	"feature_id" text NOT NULL,
	"category" text NOT NULL,
	"works" integer DEFAULT 0 NOT NULL,
	"rated_count" integer DEFAULT 0 NOT NULL,
	"rating_sum" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "user_feature_stats_user_id_period_feature_type_feature_id_category_pk" PRIMARY KEY("user_id","period","feature_type","feature_id","category"),
	CONSTRAINT "user_feature_stats_period_check" CHECK ("user_feature_stats"."period" ~ '^(all|[0-9]{4})$'),
	CONSTRAINT "user_feature_stats_feature_check" CHECK ("user_feature_stats"."feature_type" IN ('total', 'rating', 'genre', 'format', 'decade', 'director', 'creator', 'actor', 'artist')),
	CONSTRAINT "user_feature_stats_category_check" CHECK ("user_feature_stats"."category" IN ('film', 'series', 'anime', 'album')),
	CONSTRAINT "user_feature_stats_counts_check" CHECK ("user_feature_stats"."works" >= 0 AND "user_feature_stats"."rated_count" BETWEEN 0 AND "user_feature_stats"."works"
        AND "user_feature_stats"."rating_sum" BETWEEN 0 AND 100 * "user_feature_stats"."rated_count")
);
--> statement-breakpoint
CREATE TABLE "user_period_stats" (
	"user_id" uuid NOT NULL,
	"month" date NOT NULL,
	"category" text NOT NULL,
	"titles" integer DEFAULT 0 NOT NULL,
	"parts" integer DEFAULT 0 NOT NULL,
	"rewatches" integer DEFAULT 0 NOT NULL,
	"minutes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "user_period_stats_user_id_month_category_pk" PRIMARY KEY("user_id","month","category"),
	CONSTRAINT "user_period_stats_month_check" CHECK (extract(day FROM "user_period_stats"."month") = 1),
	CONSTRAINT "user_period_stats_category_check" CHECK ("user_period_stats"."category" IN ('film', 'series', 'anime', 'album')),
	CONSTRAINT "user_period_stats_counts_check" CHECK ("user_period_stats"."titles" >= 0 AND "user_period_stats"."parts" >= 0 AND "user_period_stats"."rewatches" BETWEEN 0 AND "user_period_stats"."titles"
        AND "user_period_stats"."minutes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "liked_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "in_progress_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "paused_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "dropped_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "backlog_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "stats_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_feature_stats" ADD CONSTRAINT "user_feature_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_period_stats" ADD CONSTRAINT "user_period_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_stats_checked_idx" ON "user_stats" USING btree ("stats_checked_at" NULLS FIRST);--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_state_check" CHECK ("user_stats"."liked_count" >= 0 AND "user_stats"."in_progress_count" >= 0 AND "user_stats"."paused_count" >= 0
        AND "user_stats"."dropped_count" >= 0 AND "user_stats"."backlog_count" >= 0);--> statement-breakpoint

-- Hand-written (ADR-050). Every account has a user_stats row from the moment it exists, and a
-- new account has no tracking data, so its (empty) statistics are already a valid baseline.
CREATE FUNCTION user_stats_for_new_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO user_stats (user_id, stats_checked_at) VALUES (NEW.id, now())
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER users_stats_row AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION user_stats_for_new_user();--> statement-breakpoint

-- Accounts that existed before this migration: those with nothing tracked have a valid empty
-- baseline; the others get theirs built by the nightly job (or at their next write or read).
INSERT INTO user_stats (user_id, stats_checked_at)
SELECT u.id,
  CASE WHEN EXISTS (SELECT 1 FROM user_media um WHERE um.user_id = u.id)
         OR EXISTS (SELECT 1 FROM diary_entries d WHERE d.user_id = u.id)
         OR EXISTS (SELECT 1 FROM backlog_items b WHERE b.user_id = u.id)
       THEN NULL ELSE now() END
FROM users u
ON CONFLICT (user_id) DO UPDATE SET stats_checked_at = EXCLUDED.stats_checked_at;
