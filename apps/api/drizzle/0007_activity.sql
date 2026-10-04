CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor_id" uuid NOT NULL,
	"verb" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"media_id" uuid,
	"scope" text,
	"dedupe_key" text NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bumped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_verb_check" CHECK ("activities"."verb" IN ('logged', 'rated', 'reviewed', 'created_list', 'added_to_list', 'favourited', 'followed')),
	CONSTRAINT "activities_scope_check" CHECK ("activities"."scope" IS NULL OR "activities"."scope" IN ('film', 'series', 'anime', 'album', 'track', 'artist')),
	CONSTRAINT "activities_media_check" CHECK (("activities"."verb" IN ('logged', 'rated', 'reviewed')) = ("activities"."media_id" IS NOT NULL)),
	CONSTRAINT "activities_scope_verb_check" CHECK (("activities"."verb" = 'favourited') = ("activities"."scope" IS NOT NULL)),
	CONSTRAINT "activities_like_count_check" CHECK ("activities"."like_count" >= 0),
	CONSTRAINT "activities_bumped_check" CHECK ("activities"."bumped_at" >= "activities"."created_at")
);
--> statement-breakpoint
CREATE TABLE "activity_likes" (
	"activity_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_likes_activity_id_user_id_pk" PRIMARY KEY("activity_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_likes" ADD CONSTRAINT "activity_likes_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_likes" ADD CONSTRAINT "activity_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activities_dedupe_key_uniq" ON "activities" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "activities_actor_idx" ON "activities" USING btree ("actor_id","bumped_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "activities_entity_idx" ON "activities" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "activity_likes_user_idx" ON "activity_likes" USING btree ("user_id","created_at" DESC NULLS LAST);