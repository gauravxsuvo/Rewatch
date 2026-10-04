CREATE TABLE "list_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"list_id" uuid NOT NULL,
	"media_id" uuid,
	"person_id" uuid,
	"position" text COLLATE "C" NOT NULL,
	"note" text,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_items_subject_check" CHECK (num_nonnulls("list_items"."media_id", "list_items"."person_id") = 1),
	CONSTRAINT "list_items_position_check" CHECK ("list_items"."position" ~ '^[0-9A-Za-z]{1,64}$'),
	CONSTRAINT "list_items_note_check" CHECK (char_length("list_items"."note") BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "list_likes" (
	"list_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_likes_list_id_user_id_pk" PRIMARY KEY("list_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "list_saves" (
	"list_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_saves_list_id_user_id_pk" PRIMARY KEY("list_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "lists" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"visibility" text DEFAULT 'public' NOT NULL,
	"is_ranked" boolean DEFAULT false NOT NULL,
	"cover_media_id" uuid,
	"item_count" integer DEFAULT 0 NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"save_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"moderation_state" text DEFAULT 'visible' NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lists_visibility_check" CHECK ("lists"."visibility" IN ('public', 'unlisted', 'private')),
	CONSTRAINT "lists_moderation_check" CHECK ("lists"."moderation_state" IN ('visible', 'hidden', 'removed')),
	CONSTRAINT "lists_slug_check" CHECK ("lists"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("lists"."slug") <= 120),
	CONSTRAINT "lists_title_check" CHECK (char_length("lists"."title") BETWEEN 1 AND 120),
	CONSTRAINT "lists_description_check" CHECK (char_length("lists"."description") BETWEEN 1 AND 5000),
	CONSTRAINT "lists_counts_check" CHECK ("lists"."item_count" >= 0 AND "lists"."like_count" >= 0 AND "lists"."save_count" >= 0
          AND "lists"."comment_count" >= 0 AND "lists"."version" >= 1)
);
--> statement-breakpoint
DROP INDEX "comments_review_idx";--> statement-breakpoint
ALTER TABLE "comments" ALTER COLUMN "review_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "list_id" uuid;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_likes" ADD CONSTRAINT "list_likes_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_likes" ADD CONSTRAINT "list_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_saves" ADD CONSTRAINT "list_saves_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_saves" ADD CONSTRAINT "list_saves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_cover_media_id_media_id_fk" FOREIGN KEY ("cover_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "list_items_list_media_uniq" ON "list_items" USING btree ("list_id","media_id") WHERE "list_items"."media_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "list_items_list_person_uniq" ON "list_items" USING btree ("list_id","person_id") WHERE "list_items"."person_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "list_items_position_idx" ON "list_items" USING btree ("list_id","position","id");--> statement-breakpoint
CREATE INDEX "list_items_media_idx" ON "list_items" USING btree ("media_id","list_id") WHERE "list_items"."media_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "list_items_person_idx" ON "list_items" USING btree ("person_id","list_id") WHERE "list_items"."person_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "list_likes_user_idx" ON "list_likes" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "list_saves_user_idx" ON "list_saves" USING btree ("user_id","created_at" DESC NULLS LAST,"list_id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "lists_owner_slug_uniq" ON "lists" USING btree ("owner_id","slug");--> statement-breakpoint
CREATE INDEX "lists_owner_recent_idx" ON "lists" USING btree ("owner_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "lists"."moderation_state" = 'visible';--> statement-breakpoint
CREATE INDEX "lists_owner_popular_idx" ON "lists" USING btree ("owner_id","like_count" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "lists"."moderation_state" = 'visible';--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_list_idx" ON "comments" USING btree ("list_id","created_at","id") WHERE "comments"."parent_id" IS NULL AND "comments"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "comments_review_idx" ON "comments" USING btree ("review_id","created_at","id") WHERE "comments"."parent_id" IS NULL AND "comments"."review_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_subject_check" CHECK (num_nonnulls("comments"."review_id", "comments"."list_id") = 1);--> statement-breakpoint
-- Hand-written below: drizzle-kit does not model triggers, and `list_items.position` above is
-- declared COLLATE "C" (fractional-index keys compare bytewise, ADR-016).
CREATE TRIGGER "lists_set_updated_at" BEFORE UPDATE ON "lists" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Replies go one level deep: a reply's parent must be a top-level comment under the same review
-- or the same list (this replaces the review-only check of 0005_reviews.sql).
DROP TRIGGER "comments_validate_parent" ON "comments";--> statement-breakpoint
CREATE OR REPLACE FUNCTION comments_validate_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM comments p
    WHERE p.id = NEW.parent_id AND p.parent_id IS NULL
      AND p.review_id IS NOT DISTINCT FROM NEW.review_id
      AND p.list_id IS NOT DISTINCT FROM NEW.list_id
  ) THEN
    RAISE EXCEPTION 'a reply must go under a top-level comment of the same review or list'
      USING ERRCODE = '23514', CONSTRAINT = 'comments_parent_valid';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "comments_validate_parent" BEFORE INSERT OR UPDATE OF parent_id, review_id, list_id ON "comments" FOR EACH ROW EXECUTE FUNCTION comments_validate_parent();
