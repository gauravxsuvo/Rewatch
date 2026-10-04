CREATE TABLE "notification_actors" (
	"notification_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_actors_notification_id_actor_id_pk" PRIMARY KEY("notification_id","actor_id")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"in_app" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_id_type_pk" PRIMARY KEY("user_id","type"),
	CONSTRAINT "notification_preferences_type_check" CHECK ("notification_preferences"."type" IN ('follow', 'follow_request', 'follow_accepted', 'review_like', 'list_like', 'list_save', 'comment_like', 'activity_like', 'comment', 'reply', 'mention'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"recipient_id" uuid NOT NULL,
	"type" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"group_key" text,
	"dedupe_key" text,
	"actor_count" integer DEFAULT 0 NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bumped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" IN ('follow', 'follow_request', 'follow_accepted', 'review_like', 'list_like', 'list_save', 'comment_like', 'activity_like', 'comment', 'reply', 'mention')),
	CONSTRAINT "notifications_entity_type_check" CHECK ("notifications"."entity_type" IN ('user', 'review', 'list', 'comment', 'activity')),
	CONSTRAINT "notifications_type_entity_check" CHECK ((CASE "notifications"."type"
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
        ELSE FALSE END)),
	CONSTRAINT "notifications_key_check" CHECK (num_nonnulls("notifications"."group_key", "notifications"."dedupe_key") = 1),
	CONSTRAINT "notifications_actor_count_check" CHECK ("notifications"."actor_count" >= 0),
	CONSTRAINT "notifications_bumped_check" CHECK ("notifications"."bumped_at" >= "notifications"."created_at")
);
--> statement-breakpoint
ALTER TABLE "notification_actors" ADD CONSTRAINT "notification_actors_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_actors" ADD CONSTRAINT "notification_actors_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_actors_recent_idx" ON "notification_actors" USING btree ("notification_id","created_at" DESC NULLS LAST,"actor_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_actors_actor_idx" ON "notification_actors" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_id","bumped_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("recipient_id","bumped_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_group_uniq" ON "notifications" USING btree ("recipient_id","group_key") WHERE "notifications"."read_at" IS NULL AND "notifications"."group_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_uniq" ON "notifications" USING btree ("recipient_id","dedupe_key") WHERE "notifications"."dedupe_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notifications_entity_idx" ON "notifications" USING btree ("entity_id");