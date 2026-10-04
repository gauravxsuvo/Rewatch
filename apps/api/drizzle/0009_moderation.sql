CREATE TABLE "moderation_actions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"moderator_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"target_user_id" uuid,
	"category" text,
	"message" text,
	"note" text,
	"expires_at" timestamp with time zone,
	"subject" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moderation_actions_action_check" CHECK ("moderation_actions"."action" IN ('hide', 'remove', 'restore', 'warn', 'suspend', 'unsuspend', 'ban', 'unban', 'scrub', 'dismiss')),
	CONSTRAINT "moderation_actions_entity_type_check" CHECK ("moderation_actions"."entity_type" IN ('review', 'comment', 'list', 'user')),
	CONSTRAINT "moderation_actions_category_check" CHECK ("moderation_actions"."category" IS NULL OR "moderation_actions"."category" IN ('spam', 'harassment', 'hate', 'spoilers', 'sexual', 'violence', 'impersonation', 'other')),
	CONSTRAINT "moderation_actions_message_check" CHECK ("moderation_actions"."message" IS NULL OR char_length("moderation_actions"."message") BETWEEN 1 AND 1000),
	CONSTRAINT "moderation_actions_note_check" CHECK ("moderation_actions"."note" IS NULL OR char_length("moderation_actions"."note") BETWEEN 1 AND 2000),
	CONSTRAINT "moderation_actions_expires_check" CHECK (("moderation_actions"."action" = 'suspend') = ("moderation_actions"."expires_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"reporter_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"entity_owner_id" uuid,
	"reason" text NOT NULL,
	"details" text,
	"snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"action_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_entity_type_check" CHECK ("reports"."entity_type" IN ('review', 'comment', 'list', 'user')),
	CONSTRAINT "reports_reason_check" CHECK ("reports"."reason" IN ('spam', 'harassment', 'hate', 'spoilers', 'sexual', 'violence', 'impersonation', 'other')),
	CONSTRAINT "reports_status_check" CHECK ("reports"."status" IN ('open', 'actioned', 'dismissed')),
	CONSTRAINT "reports_details_check" CHECK ("reports"."details" IS NULL OR char_length("reports"."details") BETWEEN 1 AND 2000),
	CONSTRAINT "reports_resolved_check" CHECK (("reports"."status" = 'open') = ("reports"."resolved_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_entity_type_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_entity_check";--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_moderator_id_users_id_fk" FOREIGN KEY ("moderator_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_entity_owner_id_users_id_fk" FOREIGN KEY ("entity_owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_action_id_moderation_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."moderation_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moderation_actions_entity_idx" ON "moderation_actions" USING btree ("entity_type","entity_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "moderation_actions_target_idx" ON "moderation_actions" USING btree ("target_user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "moderation_actions_recent_idx" ON "moderation_actions" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "moderation_actions_moderator_idx" ON "moderation_actions" USING btree ("moderator_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "reports_open_uniq" ON "reports" USING btree ("reporter_id","entity_type","entity_id") WHERE "reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "reports_open_entity_idx" ON "reports" USING btree ("entity_type","entity_id","created_at") WHERE "reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "reports_entity_idx" ON "reports" USING btree ("entity_type","entity_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "reports_owner_idx" ON "reports" USING btree ("entity_owner_id");--> statement-breakpoint
CREATE INDEX "reports_reporter_idx" ON "reports" USING btree ("reporter_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "reports_resolved_idx" ON "reports" USING btree ("resolved_at") WHERE "reports"."status" <> 'open';--> statement-breakpoint
CREATE INDEX "users_restricted_idx" ON "users" USING btree ("status","id") WHERE "users"."status" IN ('suspended', 'banned');--> statement-breakpoint
CREATE INDEX "lists_moderated_idx" ON "lists" USING btree ("id") WHERE "lists"."moderation_state" <> 'visible';--> statement-breakpoint
CREATE INDEX "comments_moderated_idx" ON "comments" USING btree ("id") WHERE "comments"."moderation_state" <> 'visible';--> statement-breakpoint
CREATE INDEX "reviews_moderated_idx" ON "reviews" USING btree ("id") WHERE "reviews"."moderation_state" <> 'visible';--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" IN ('follow', 'follow_request', 'follow_accepted', 'review_like', 'list_like', 'list_save', 'comment_like', 'activity_like', 'comment', 'reply', 'mention', 'moderation'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_entity_type_check" CHECK ("notifications"."entity_type" IN ('user', 'review', 'list', 'comment', 'activity', 'moderation_action'));--> statement-breakpoint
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
        WHEN 'mention' THEN "notifications"."entity_type" IN ('comment', 'review')
        WHEN 'moderation' THEN "notifications"."entity_type" = 'moderation_action'
        ELSE FALSE END));--> statement-breakpoint
CREATE FUNCTION moderation_actions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'moderation_actions is append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  -- Erasing an account may empty the references to it (ON DELETE SET NULL); nothing else may change.
  IF (NEW.moderator_id IS NULL OR NEW.moderator_id IS NOT DISTINCT FROM OLD.moderator_id)
     AND (NEW.target_user_id IS NULL OR NEW.target_user_id IS NOT DISTINCT FROM OLD.target_user_id)
     AND (to_jsonb(NEW) - 'moderator_id' - 'target_user_id') = (to_jsonb(OLD) - 'moderator_id' - 'target_user_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'moderation_actions is append-only' USING ERRCODE = 'restrict_violation';
END
$$;--> statement-breakpoint
CREATE TRIGGER "moderation_actions_immutable" BEFORE UPDATE OR DELETE ON "moderation_actions" FOR EACH ROW EXECUTE FUNCTION moderation_actions_immutable();--> statement-breakpoint
CREATE TRIGGER "moderation_actions_no_truncate" BEFORE TRUNCATE ON "moderation_actions" FOR EACH STATEMENT EXECUTE FUNCTION moderation_actions_immutable();
