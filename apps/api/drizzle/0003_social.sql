CREATE TABLE "blocks" (
	"blocker_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_blocker_id_blocked_id_pk" PRIMARY KEY("blocker_id","blocked_id"),
	CONSTRAINT "blocks_self_check" CHECK ("blocks"."blocker_id" <> "blocks"."blocked_id")
);
--> statement-breakpoint
CREATE TABLE "follows" (
	"follower_id" uuid NOT NULL,
	"followee_id" uuid NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "follows_follower_id_followee_id_pk" PRIMARY KEY("follower_id","followee_id"),
	CONSTRAINT "follows_status_check" CHECK ("follows"."status" IN ('accepted', 'pending')),
	CONSTRAINT "follows_self_check" CHECK ("follows"."follower_id" <> "follows"."followee_id")
);
--> statement-breakpoint
CREATE TABLE "mutes" (
	"muter_id" uuid NOT NULL,
	"muted_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mutes_muter_id_muted_id_pk" PRIMARY KEY("muter_id","muted_id"),
	CONSTRAINT "mutes_self_check" CHECK ("mutes"."muter_id" <> "mutes"."muted_id")
);
--> statement-breakpoint
CREATE TABLE "profile_favourites" (
	"user_id" uuid NOT NULL,
	"category" text NOT NULL,
	"position" smallint NOT NULL,
	"media_id" uuid,
	"person_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_favourites_user_id_category_position_pk" PRIMARY KEY("user_id","category","position"),
	CONSTRAINT "profile_favourites_category_check" CHECK ("profile_favourites"."category" IN ('film', 'series', 'anime', 'album', 'track', 'artist')),
	CONSTRAINT "profile_favourites_position_check" CHECK ("profile_favourites"."position" BETWEEN 1 AND 5),
	CONSTRAINT "profile_favourites_arc_check" CHECK (num_nonnulls("profile_favourites"."media_id", "profile_favourites"."person_id") = 1),
	CONSTRAINT "profile_favourites_artist_check" CHECK (("profile_favourites"."category" = 'artist') = ("profile_favourites"."person_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uploads_purpose_check" CHECK ("uploads"."purpose" IN ('avatar', 'banner')),
	CONSTRAINT "uploads_storage_key_check" CHECK ("uploads"."storage_key" ~ '^[a-z]+/[0-9a-f-]{36}\.webp$')
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text,
	"bio" text,
	"pronouns" text,
	"location" text,
	"website_url" text,
	"avatar_key" text,
	"banner_key" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_profiles_display_name_check" CHECK (char_length("user_profiles"."display_name") <= 50),
	CONSTRAINT "user_profiles_bio_check" CHECK (char_length("user_profiles"."bio") <= 500),
	CONSTRAINT "user_profiles_pronouns_check" CHECK (char_length("user_profiles"."pronouns") <= 30),
	CONSTRAINT "user_profiles_location_check" CHECK (char_length("user_profiles"."location") <= 60),
	CONSTRAINT "user_profiles_website_url_check" CHECK (char_length("user_profiles"."website_url") <= 200 AND "user_profiles"."website_url" ~ '^https?://')
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"profile_visibility" text DEFAULT 'public' NOT NULL,
	"favourites_visibility" text DEFAULT 'public' NOT NULL,
	"activity_visibility" text DEFAULT 'public' NOT NULL,
	"diary_visibility" text DEFAULT 'public' NOT NULL,
	"ratings_visibility" text DEFAULT 'public' NOT NULL,
	"backlog_visibility" text DEFAULT 'public' NOT NULL,
	"default_list_visibility" text DEFAULT 'public' NOT NULL,
	"require_follow_approval" boolean DEFAULT false NOT NULL,
	"show_spoilers" text DEFAULT 'progress' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_profile_visibility_check" CHECK ("user_settings"."profile_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_favourites_visibility_check" CHECK ("user_settings"."favourites_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_activity_visibility_check" CHECK ("user_settings"."activity_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_diary_visibility_check" CHECK ("user_settings"."diary_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_ratings_visibility_check" CHECK ("user_settings"."ratings_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_backlog_visibility_check" CHECK ("user_settings"."backlog_visibility" IN ('public', 'followers', 'private')),
	CONSTRAINT "user_settings_default_list_visibility_check" CHECK ("user_settings"."default_list_visibility" IN ('public', 'unlisted', 'private')),
	CONSTRAINT "user_settings_show_spoilers_check" CHECK ("user_settings"."show_spoilers" IN ('never', 'progress', 'always'))
);
--> statement-breakpoint
CREATE TABLE "user_stats" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"followers_count" integer DEFAULT 0 NOT NULL,
	"following_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "user_stats_followers_check" CHECK ("user_stats"."followers_count" >= 0),
	CONSTRAINT "user_stats_following_check" CHECK ("user_stats"."following_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_users_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_users_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_follower_id_users_id_fk" FOREIGN KEY ("follower_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_followee_id_users_id_fk" FOREIGN KEY ("followee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mutes" ADD CONSTRAINT "mutes_muter_id_users_id_fk" FOREIGN KEY ("muter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mutes" ADD CONSTRAINT "mutes_muted_id_users_id_fk" FOREIGN KEY ("muted_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_favourites" ADD CONSTRAINT "profile_favourites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_favourites" ADD CONSTRAINT "profile_favourites_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_favourites" ADD CONSTRAINT "profile_favourites_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "blocks_blocked_idx" ON "blocks" USING btree ("blocked_id","blocker_id");--> statement-breakpoint
CREATE INDEX "follows_followee_idx" ON "follows" USING btree ("followee_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "follows_follower_idx" ON "follows" USING btree ("follower_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "mutes_muted_idx" ON "mutes" USING btree ("muted_id","muter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "profile_favourites_media_key" ON "profile_favourites" USING btree ("user_id","category","media_id") WHERE "profile_favourites"."media_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "profile_favourites_person_key" ON "profile_favourites" USING btree ("user_id","category","person_id") WHERE "profile_favourites"."person_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "profile_favourites_media_idx" ON "profile_favourites" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "profile_favourites_person_idx" ON "profile_favourites" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uploads_storage_key_key" ON "uploads" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "uploads_owner_idx" ON "uploads" USING btree ("owner_id");--> statement-breakpoint
-- Hand-written: keep updated_at current (drizzle-kit does not model triggers).
CREATE TRIGGER "user_profiles_set_updated_at" BEFORE UPDATE ON "user_profiles" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER "user_settings_set_updated_at" BEFORE UPDATE ON "user_settings" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
