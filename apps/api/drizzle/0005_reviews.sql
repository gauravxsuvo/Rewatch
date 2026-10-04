CREATE TABLE "comment_likes" (
	"comment_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_likes_comment_id_user_id_pk" PRIMARY KEY("comment_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"author_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"parent_id" uuid,
	"body" text NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"moderation_state" text DEFAULT 'visible' NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_moderation_check" CHECK ("comments"."moderation_state" IN ('visible', 'hidden', 'removed')),
	CONSTRAINT "comments_body_check" CHECK (char_length("comments"."body") <= 5000
        AND ("comments"."deleted_at" IS NOT NULL OR char_length("comments"."body") >= 1)),
	CONSTRAINT "comments_like_count_check" CHECK ("comments"."like_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "review_likes" (
	"review_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_likes_review_id_user_id_pk" PRIMARY KEY("review_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"diary_entry_id" uuid,
	"body" text NOT NULL,
	"rating" smallint,
	"contains_spoilers" boolean DEFAULT false NOT NULL,
	"spoiler_through_media_id" uuid,
	"like_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL,
	"moderation_state" text DEFAULT 'visible' NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_moderation_check" CHECK ("reviews"."moderation_state" IN ('visible', 'hidden', 'removed')),
	CONSTRAINT "reviews_rating_check" CHECK ("reviews"."rating" BETWEEN 1 AND 100),
	CONSTRAINT "reviews_body_check" CHECK (char_length("reviews"."body") <= 20000
          AND ("reviews"."deleted_at" IS NOT NULL OR char_length("reviews"."body") >= 1)),
	CONSTRAINT "reviews_counts_check" CHECK ("reviews"."like_count" >= 0 AND "reviews"."comment_count" >= 0),
	CONSTRAINT "reviews_spoiler_scope_check" CHECK ("reviews"."spoiler_through_media_id" IS NULL OR "reviews"."contains_spoilers")
);
--> statement-breakpoint
ALTER TABLE "media_stats" DROP CONSTRAINT "media_stats_counts_check";--> statement-breakpoint
ALTER TABLE "media_stats" ADD COLUMN "review_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "comment_likes" ADD CONSTRAINT "comment_likes_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_likes" ADD CONSTRAINT "comment_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_comments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_likes" ADD CONSTRAINT "review_likes_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_likes" ADD CONSTRAINT "review_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_diary_entry_id_diary_entries_id_fk" FOREIGN KEY ("diary_entry_id") REFERENCES "public"."diary_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_spoiler_through_media_id_media_id_fk" FOREIGN KEY ("spoiler_through_media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_likes_user_idx" ON "comment_likes" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "comments_review_idx" ON "comments" USING btree ("review_id","created_at","id") WHERE "comments"."parent_id" IS NULL;--> statement-breakpoint
CREATE INDEX "comments_replies_idx" ON "comments" USING btree ("parent_id","created_at","id") WHERE "comments"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "comments_author_idx" ON "comments" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "comments_deleted_idx" ON "comments" USING btree ("deleted_at") WHERE "comments"."deleted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "review_likes_user_idx" ON "review_likes" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_user_media_uniq" ON "reviews" USING btree ("user_id","media_id") WHERE "reviews"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "reviews_media_recent_idx" ON "reviews" USING btree ("media_id","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "reviews"."deleted_at" IS NULL AND "reviews"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "reviews_media_popular_idx" ON "reviews" USING btree ("media_id","like_count" DESC NULLS LAST,"published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "reviews"."deleted_at" IS NULL AND "reviews"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "reviews_user_idx" ON "reviews" USING btree ("user_id","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "reviews"."deleted_at" IS NULL AND "reviews"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "reviews_diary_entry_idx" ON "reviews" USING btree ("diary_entry_id") WHERE "reviews"."diary_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reviews_deleted_idx" ON "reviews" USING btree ("deleted_at") WHERE "reviews"."deleted_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "media_stats" ADD CONSTRAINT "media_stats_counts_check" CHECK ("media_stats"."rating_count" >= 0 AND "media_stats"."rating_sum" >= 0 AND "media_stats"."completed_count" >= 0
        AND "media_stats"."in_progress_count" >= 0 AND "media_stats"."backlog_count" >= 0 AND "media_stats"."like_count" >= 0
        AND "media_stats"."review_count" >= 0);--> statement-breakpoint
-- Hand-written below: drizzle-kit does not model triggers.
CREATE TRIGGER "reviews_set_updated_at" BEFORE UPDATE ON "reviews" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER "comments_set_updated_at" BEFORE UPDATE ON "comments" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Replies go one level deep: a reply's parent must be a top-level comment of the same review.
CREATE FUNCTION comments_validate_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM comments p
    WHERE p.id = NEW.parent_id AND p.review_id = NEW.review_id AND p.parent_id IS NULL
  ) THEN
    RAISE EXCEPTION 'a reply must go under a top-level comment of the same review'
      USING ERRCODE = '23514', CONSTRAINT = 'comments_parent_valid';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "comments_validate_parent" BEFORE INSERT OR UPDATE OF parent_id, review_id ON "comments" FOR EACH ROW EXECUTE FUNCTION comments_validate_parent();
