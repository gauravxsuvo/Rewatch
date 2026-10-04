CREATE TABLE "discussion_votes" (
	"discussion_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussion_votes_discussion_id_user_id_pk" PRIMARY KEY("discussion_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "discussions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"author_id" uuid NOT NULL,
	"media_id" uuid,
	"person_id" uuid,
	"subject_id" uuid GENERATED ALWAYS AS (coalesce(media_id, person_id)) STORED,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"contains_spoilers" boolean DEFAULT false NOT NULL,
	"spoiler_through_media_id" uuid,
	"vote_count" integer DEFAULT 0 NOT NULL,
	"reply_count" integer DEFAULT 0 NOT NULL,
	"moderation_state" text DEFAULT 'visible' NOT NULL,
	"pinned_at" timestamp with time zone,
	"pinned_by" uuid,
	"locked_at" timestamp with time zone,
	"locked_by" uuid,
	"locked_by_staff" boolean DEFAULT false NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussions_moderation_check" CHECK ("discussions"."moderation_state" IN ('visible', 'hidden', 'removed')),
	CONSTRAINT "discussions_subject_check" CHECK (num_nonnulls("discussions"."media_id", "discussions"."person_id") = 1),
	CONSTRAINT "discussions_title_check" CHECK (char_length("discussions"."title") <= 140
          AND ("discussions"."deleted_at" IS NOT NULL OR char_length("discussions"."title") >= 1)),
	CONSTRAINT "discussions_body_check" CHECK (char_length("discussions"."body") <= 10000),
	CONSTRAINT "discussions_counts_check" CHECK ("discussions"."vote_count" >= 0 AND "discussions"."reply_count" >= 0),
	CONSTRAINT "discussions_spoiler_scope_check" CHECK (("discussions"."contains_spoilers" OR "discussions"."spoiler_through_media_id" IS NULL)
          AND ("discussions"."person_id" IS NULL OR NOT "discussions"."contains_spoilers")),
	CONSTRAINT "discussions_pinned_check" CHECK (("discussions"."pinned_at" IS NULL) <= ("discussions"."pinned_by" IS NULL)),
	CONSTRAINT "discussions_locked_check" CHECK (("discussions"."locked_at" IS NOT NULL OR ("discussions"."locked_by" IS NULL AND NOT "discussions"."locked_by_staff")))
);
--> statement-breakpoint
ALTER TABLE "moderation_actions" DROP CONSTRAINT "moderation_actions_entity_type_check";--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_entity_type_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_entity_type_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_entity_check";--> statement-breakpoint
ALTER TABLE "comments" DROP CONSTRAINT "comments_subject_check";--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "discussion_id" uuid;--> statement-breakpoint
ALTER TABLE "discussion_votes" ADD CONSTRAINT "discussion_votes_discussion_id_discussions_id_fk" FOREIGN KEY ("discussion_id") REFERENCES "public"."discussions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_votes" ADD CONSTRAINT "discussion_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_spoiler_through_media_id_media_id_fk" FOREIGN KEY ("spoiler_through_media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_pinned_by_users_id_fk" FOREIGN KEY ("pinned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussions" ADD CONSTRAINT "discussions_locked_by_users_id_fk" FOREIGN KEY ("locked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discussion_votes_user_idx" ON "discussion_votes" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "discussions_subject_active_idx" ON "discussions" USING btree ("subject_id","last_activity_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_subject_new_idx" ON "discussions" USING btree ("subject_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_subject_top_idx" ON "discussions" USING btree ("subject_id","vote_count" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_pinned_idx" ON "discussions" USING btree ("subject_id","pinned_at" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible' AND "discussions"."pinned_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discussions_recent_idx" ON "discussions" USING btree ("last_activity_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_created_idx" ON "discussions" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_top_idx" ON "discussions" USING btree ("vote_count" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "discussions"."deleted_at" IS NULL AND "discussions"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "discussions_author_idx" ON "discussions" USING btree ("author_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "discussions_media_idx" ON "discussions" USING btree ("media_id") WHERE "discussions"."media_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discussions_person_idx" ON "discussions" USING btree ("person_id") WHERE "discussions"."person_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discussions_spoiler_media_idx" ON "discussions" USING btree ("spoiler_through_media_id") WHERE "discussions"."spoiler_through_media_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discussions_deleted_idx" ON "discussions" USING btree ("deleted_at") WHERE "discussions"."deleted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discussions_moderated_idx" ON "discussions" USING btree ("id") WHERE "discussions"."moderation_state" <> 'visible';--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_discussion_id_discussions_id_fk" FOREIGN KEY ("discussion_id") REFERENCES "public"."discussions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_discussion_idx" ON "comments" USING btree ("discussion_id","created_at","id") WHERE "comments"."parent_id" IS NULL AND "comments"."discussion_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_entity_type_check" CHECK ("moderation_actions"."entity_type" IN ('review', 'comment', 'list', 'discussion', 'user'));--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_entity_type_check" CHECK ("reports"."entity_type" IN ('review', 'comment', 'list', 'discussion', 'user'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_entity_type_check" CHECK ("notifications"."entity_type" IN ('user', 'review', 'list', 'comment', 'discussion', 'activity', 'moderation_action'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_entity_check" CHECK ((CASE "notifications"."type"
        WHEN 'follow' THEN "notifications"."entity_type" = 'user'
        WHEN 'follow_request' THEN "notifications"."entity_type" = 'user'
        WHEN 'follow_accepted' THEN "notifications"."entity_type" = 'user'
        WHEN 'review_like' THEN "notifications"."entity_type" = 'review'
        WHEN 'list_like' THEN "notifications"."entity_type" = 'list'
        WHEN 'list_save' THEN "notifications"."entity_type" = 'list'
        WHEN 'comment_like' THEN "notifications"."entity_type" = 'comment'
        WHEN 'activity_like' THEN "notifications"."entity_type" = 'activity'
        WHEN 'comment' THEN "notifications"."entity_type" = 'comment'
        WHEN 'reply' THEN "notifications"."entity_type" = 'comment'
        WHEN 'mention' THEN "notifications"."entity_type" IN ('comment', 'review', 'discussion')
        WHEN 'moderation' THEN "notifications"."entity_type" = 'moderation_action'
        ELSE FALSE END));--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_subject_check" CHECK (num_nonnulls("comments"."review_id", "comments"."list_id", "comments"."discussion_id") = 1);--> statement-breakpoint
CREATE TRIGGER "discussions_set_updated_at" BEFORE UPDATE ON "discussions" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Replies go one level deep: a reply's parent must be a top-level comment under the same review,
-- list or discussion (this replaces the check of 0006_lists.sql).
DROP TRIGGER "comments_validate_parent" ON "comments";--> statement-breakpoint
CREATE OR REPLACE FUNCTION comments_validate_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM comments p
    WHERE p.id = NEW.parent_id AND p.parent_id IS NULL
      AND p.review_id IS NOT DISTINCT FROM NEW.review_id
      AND p.list_id IS NOT DISTINCT FROM NEW.list_id
      AND p.discussion_id IS NOT DISTINCT FROM NEW.discussion_id
  ) THEN
    RAISE EXCEPTION 'a reply must go under a top-level comment of the same review, list or discussion'
      USING ERRCODE = '23514', CONSTRAINT = 'comments_parent_valid';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "comments_validate_parent" BEFORE INSERT OR UPDATE OF parent_id, review_id, list_id, discussion_id ON "comments" FOR EACH ROW EXECUTE FUNCTION comments_validate_parent();