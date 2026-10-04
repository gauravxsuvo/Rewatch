CREATE TABLE "media_moods" (
	"media_id" uuid NOT NULL,
	"mood_id" smallint NOT NULL,
	"derived" real DEFAULT 0 NOT NULL,
	"votes" integer DEFAULT 0 NOT NULL,
	"score" real GENERATED ALWAYS AS (1 - (1 - derived) * (1 - votes::real / (votes + 2))) STORED NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_moods_media_id_mood_id_pk" PRIMARY KEY("media_id","mood_id"),
	CONSTRAINT "media_moods_derived_check" CHECK ("media_moods"."derived" >= 0 AND "media_moods"."derived" <= 1),
	CONSTRAINT "media_moods_votes_check" CHECK ("media_moods"."votes" >= 0),
	CONSTRAINT "media_moods_not_empty_check" CHECK ("media_moods"."derived" > 0 OR "media_moods"."votes" > 0)
);
--> statement-breakpoint
CREATE TABLE "media_tag_votes" (
	"media_id" uuid NOT NULL,
	"mood_id" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_tag_votes_media_id_mood_id_user_id_pk" PRIMARY KEY("media_id","mood_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "recommendation_feedback" (
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"feedback" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recommendation_feedback_user_id_media_id_pk" PRIMARY KEY("user_id","media_id"),
	CONSTRAINT "recommendation_feedback_check" CHECK ("recommendation_feedback"."feedback" IN ('dismissed', 'not_interested', 'already_seen'))
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"category" text NOT NULL,
	"score" real NOT NULL,
	"sources" text[] NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recommendations_user_id_media_id_pk" PRIMARY KEY("user_id","media_id"),
	CONSTRAINT "recommendations_category_check" CHECK ("recommendations"."category" IN ('film', 'series', 'anime', 'album')),
	CONSTRAINT "recommendations_score_check" CHECK ("recommendations"."score" > 0),
	CONSTRAINT "recommendations_sources_check" CHECK (cardinality("recommendations"."sources") > 0 AND "recommendations"."sources" <@ ARRAY['content', 'neighbours', 'following', 'related', 'popular']::text[]),
	CONSTRAINT "recommendations_reasons_check" CHECK (jsonb_typeof("recommendations"."reasons") = 'array')
);
--> statement-breakpoint
ALTER TABLE "user_taste" ADD COLUMN "recs_computed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media_moods" ADD CONSTRAINT "media_moods_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_moods" ADD CONSTRAINT "media_moods_mood_id_genres_id_fk" FOREIGN KEY ("mood_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tag_votes" ADD CONSTRAINT "media_tag_votes_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tag_votes" ADD CONSTRAINT "media_tag_votes_mood_id_genres_id_fk" FOREIGN KEY ("mood_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tag_votes" ADD CONSTRAINT "media_tag_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_feedback" ADD CONSTRAINT "recommendation_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_feedback" ADD CONSTRAINT "recommendation_feedback_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_moods_mood_idx" ON "media_moods" USING btree ("mood_id","score" DESC NULLS LAST,"media_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_tag_votes_user_idx" ON "media_tag_votes" USING btree ("user_id","media_id");--> statement-breakpoint
CREATE INDEX "recommendation_feedback_media_idx" ON "recommendation_feedback" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "recommendation_feedback_user_idx" ON "recommendation_feedback" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recommendations_user_score_idx" ON "recommendations" USING btree ("user_id","score" DESC NULLS LAST,"media_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recommendations_user_category_idx" ON "recommendations" USING btree ("user_id","category","score" DESC NULLS LAST,"media_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recommendations_computed_idx" ON "recommendations" USING btree ("computed_at");

--> statement-breakpoint
-- Hand-written: the curated moods (`MOODS` in @rewatch/contracts; a test keeps the two equal).
INSERT INTO "genres" ("slug", "name", "type", "applies_to") VALUES
  ('feel-good', 'Feel-good', 'mood', '{film,series,album}'),
  ('cozy', 'Cozy', 'mood', '{film,series,album}'),
  ('funny', 'Funny', 'mood', '{film,series}'),
  ('romantic', 'Romantic', 'mood', '{film,series,album}'),
  ('heartbreaking', 'Heartbreaking', 'mood', '{film,series}'),
  ('tense', 'Tense', 'mood', '{film,series}'),
  ('scary', 'Scary', 'mood', '{film,series}'),
  ('dark', 'Dark', 'mood', '{film,series,album}'),
  ('mind-bending', 'Mind-bending', 'mood', '{film,series,album}'),
  ('epic', 'Epic', 'mood', '{film,series,album}'),
  ('adrenaline', 'Adrenaline', 'mood', '{film,series,album}'),
  ('thought-provoking', 'Thought-provoking', 'mood', '{film,series}'),
  ('chill', 'Chill', 'mood', '{film,series,album}'),
  ('energetic', 'Energetic', 'mood', '{album}'),
  ('melancholy', 'Melancholy', 'mood', '{film,series,album}');
