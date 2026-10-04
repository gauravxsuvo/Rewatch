-- Hand-written: IMMUTABLE wrapper so unaccent can be used in generated columns and
-- indexes (unaccent() itself is STABLE because its dictionary could change).
CREATE OR REPLACE FUNCTION immutable_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;
--> statement-breakpoint
CREATE TABLE "external_ids" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"media_id" uuid,
	"person_id" uuid,
	"namespace" text NOT NULL,
	"external_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_ids_arc_check" CHECK (num_nonnulls("external_ids"."media_id", "external_ids"."person_id") = 1),
	CONSTRAINT "external_ids_namespace_check" CHECK ("external_ids"."namespace" ~ '^[a-z0-9]+(:[a-z0-9-]+)?$'),
	CONSTRAINT "external_ids_external_id_check" CHECK (char_length("external_ids"."external_id") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "genres" (
	"id" smallint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "genres_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 32767 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"applies_to" text[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "genres_type_check" CHECK ("genres"."type" IN ('genre', 'format', 'mood', 'theme')),
	CONSTRAINT "genres_slug_check" CHECK ("genres"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"parent_id" uuid,
	"position" integer,
	"disc_number" smallint,
	"slug" text,
	"title" text NOT NULL,
	"original_title" text,
	"sort_title" text,
	"overview" text,
	"tagline" text,
	"release_date" date,
	"release_year" smallint,
	"end_date" date,
	"runtime_minutes" integer,
	"duration_ms" integer,
	"status" text,
	"original_language" text,
	"countries" text[] DEFAULT '{}' NOT NULL,
	"poster_url" text,
	"backdrop_url" text,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"child_count" integer DEFAULT 0 NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', immutable_unaccent(coalesce(title, ''))), 'A') || setweight(to_tsvector('simple', immutable_unaccent(coalesce(original_title, ''))), 'B')) STORED NOT NULL,
	"is_adult" boolean DEFAULT false NOT NULL,
	"merged_into_id" uuid,
	"metadata_refreshed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_position_check" CHECK (("media"."parent_id" IS NULL) = ("media"."position" IS NULL)),
	CONSTRAINT "media_position_range_check" CHECK ("media"."position" >= 0),
	CONSTRAINT "media_disc_number_check" CHECK ("media"."disc_number" BETWEEN 1 AND 99),
	CONSTRAINT "media_slug_check" CHECK ("media"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("media"."slug") <= 120),
	CONSTRAINT "media_title_check" CHECK (char_length("media"."title") BETWEEN 1 AND 500),
	CONSTRAINT "media_original_title_check" CHECK (char_length("media"."original_title") <= 500),
	CONSTRAINT "media_overview_check" CHECK (char_length("media"."overview") <= 10000),
	CONSTRAINT "media_tagline_check" CHECK (char_length("media"."tagline") <= 500),
	CONSTRAINT "media_release_year_check" CHECK ("media"."release_year" BETWEEN 1800 AND 2200),
	CONSTRAINT "media_runtime_check" CHECK ("media"."runtime_minutes" > 0 AND "media"."duration_ms" > 0),
	CONSTRAINT "media_status_check" CHECK ("media"."status" IN ('announced', 'released', 'airing', 'ended', 'canceled')),
	CONSTRAINT "media_language_check" CHECK ("media"."original_language" ~ '^[a-z]{2,3}$'),
	CONSTRAINT "media_attributes_check" CHECK (jsonb_typeof("media"."attributes") = 'object'),
	CONSTRAINT "media_merged_into_check" CHECK ("media"."merged_into_id" <> "media"."id")
);
--> statement-breakpoint
CREATE TABLE "media_credits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"media_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role" text NOT NULL,
	"character_name" text,
	"position" integer DEFAULT 0 NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "media_credits_role_check" CHECK ("media_credits"."role" IN ('director', 'creator', 'writer', 'cast', 'composer', 'producer', 'cinematographer', 'editor', 'artist', 'featured_artist', 'songwriter', 'performer', 'studio')),
	CONSTRAINT "media_credits_character_check" CHECK (char_length("media_credits"."character_name") <= 300)
);
--> statement-breakpoint
CREATE TABLE "media_genres" (
	"media_id" uuid NOT NULL,
	"genre_id" smallint NOT NULL,
	"weight" real DEFAULT 1 NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "media_genres_media_id_genre_id_pk" PRIMARY KEY("media_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE "media_kinds" (
	"code" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"label_plural" text NOT NULL,
	"parent_kind" text,
	"addressed_by" text NOT NULL,
	"is_top_level" boolean NOT NULL,
	"allowed_statuses" text[] NOT NULL,
	"tracks_progress" boolean NOT NULL,
	"consumption_verb" text NOT NULL,
	"sort_order" smallint NOT NULL,
	CONSTRAINT "media_kinds_code_check" CHECK ("media_kinds"."code" IN ('film', 'series', 'season', 'episode', 'album', 'track')),
	CONSTRAINT "media_kinds_addressed_by_check" CHECK ("media_kinds"."addressed_by" IN ('slug', 'position')),
	CONSTRAINT "media_kinds_consumption_verb_check" CHECK ("media_kinds"."consumption_verb" IN ('watch', 'listen', 'read', 'play'))
);
--> statement-breakpoint
CREATE TABLE "media_relations" (
	"from_media_id" uuid NOT NULL,
	"to_media_id" uuid NOT NULL,
	"type" text NOT NULL,
	"position" integer,
	"source" text NOT NULL,
	CONSTRAINT "media_relations_from_media_id_type_to_media_id_pk" PRIMARY KEY("from_media_id","type","to_media_id"),
	CONSTRAINT "media_relations_type_check" CHECK ("media_relations"."type" IN ('sequel_of', 'prequel_of', 'adaptation_of', 'remake_of', 'spin_off_of', 'soundtrack_of', 'appears_on', 'version_of', 'related')),
	CONSTRAINT "media_relations_self_check" CHECK ("media_relations"."from_media_id" <> "media_relations"."to_media_id")
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"sort_name" text,
	"slug" text NOT NULL,
	"bio" text,
	"image_url" text,
	"born_on" date,
	"died_on" date,
	"formed_year" smallint,
	"disbanded_year" smallint,
	"country" text,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', immutable_unaccent(coalesce(name, ''))), 'A') || setweight(to_tsvector('simple', immutable_unaccent(coalesce(sort_name, ''))), 'B')) STORED NOT NULL,
	"merged_into_id" uuid,
	"metadata_refreshed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_kind_check" CHECK ("people"."kind" IN ('person', 'group')),
	CONSTRAINT "people_slug_check" CHECK ("people"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("people"."slug") <= 120),
	CONSTRAINT "people_name_check" CHECK (char_length("people"."name") BETWEEN 1 AND 300),
	CONSTRAINT "people_bio_check" CHECK (char_length("people"."bio") <= 10000),
	CONSTRAINT "people_merged_into_check" CHECK ("people"."merged_into_id" <> "people"."id")
);
--> statement-breakpoint
CREATE TABLE "provider_fetches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"request_key" text NOT NULL,
	"status" smallint NOT NULL,
	"payload" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_fetches_key_check" CHECK (char_length("provider_fetches"."request_key") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "external_ids" ADD CONSTRAINT "external_ids_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ids" ADD CONSTRAINT "external_ids_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_kind_media_kinds_code_fk" FOREIGN KEY ("kind") REFERENCES "public"."media_kinds"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_parent_id_media_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_merged_into_id_media_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_credits" ADD CONSTRAINT "media_credits_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_credits" ADD CONSTRAINT "media_credits_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_genres" ADD CONSTRAINT "media_genres_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_genres" ADD CONSTRAINT "media_genres_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_kinds" ADD CONSTRAINT "media_kinds_parent_kind_media_kinds_code_fk" FOREIGN KEY ("parent_kind") REFERENCES "public"."media_kinds"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_relations" ADD CONSTRAINT "media_relations_from_media_id_media_id_fk" FOREIGN KEY ("from_media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_relations" ADD CONSTRAINT "media_relations_to_media_id_media_id_fk" FOREIGN KEY ("to_media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_merged_into_id_people_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_ids_media_key" ON "external_ids" USING btree ("namespace","external_id") WHERE "external_ids"."media_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "external_ids_person_key" ON "external_ids" USING btree ("namespace","external_id") WHERE "external_ids"."person_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_ids_media_idx" ON "external_ids" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "external_ids_person_idx" ON "external_ids" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "genres_slug_key" ON "genres" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "media_kind_slug_key" ON "media" USING btree ("kind","slug") WHERE "media"."slug" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "media_children_key" ON "media" USING btree ("parent_id",coalesce("disc_number", 1),"position") WHERE "media"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "media_catalog_idx" ON "media" USING btree ("kind",coalesce("release_date", make_date("release_year", 1, 1), '0001-01-01'::date) DESC,"id" DESC) WHERE "media"."parent_id" IS NULL AND "media"."merged_into_id" IS NULL;--> statement-breakpoint
CREATE INDEX "media_search_vector_idx" ON "media" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "media_title_trgm_idx" ON "media" USING gin (immutable_unaccent(lower("title")) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "media_merged_into_idx" ON "media" USING btree ("merged_into_id") WHERE "media"."merged_into_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "media_refresh_idx" ON "media" USING btree ("metadata_refreshed_at") WHERE "media"."parent_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "media_credits_key" ON "media_credits" USING btree ("media_id","person_id","role",coalesce("character_name", ''),"source");--> statement-breakpoint
CREATE INDEX "media_credits_person_role_idx" ON "media_credits" USING btree ("person_id","role","media_id");--> statement-breakpoint
CREATE INDEX "media_credits_media_role_idx" ON "media_credits" USING btree ("media_id","role","position");--> statement-breakpoint
CREATE INDEX "media_genres_genre_media_idx" ON "media_genres" USING btree ("genre_id","media_id");--> statement-breakpoint
CREATE INDEX "media_relations_to_idx" ON "media_relations" USING btree ("to_media_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "people_slug_key" ON "people" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "people_search_vector_idx" ON "people" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "people_name_trgm_idx" ON "people" USING gin (immutable_unaccent(lower("name")) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "provider_fetches_fetched_at_idx" ON "provider_fetches" USING btree ("fetched_at");--> statement-breakpoint
CREATE INDEX "provider_fetches_key_idx" ON "provider_fetches" USING btree ("provider","request_key","fetched_at" DESC NULLS LAST);--> statement-breakpoint
-- Hand-written below: triggers and seed data (drizzle-kit does not model these).
CREATE TRIGGER "media_set_updated_at" BEFORE UPDATE ON "media" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER "people_set_updated_at" BEFORE UPDATE ON "people" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- Hierarchy and addressing rules come from media_kinds: a season's parent must be
-- a series, top-level kinds have no parent, slug-addressed kinds carry a slug and
-- position-addressed kinds do not. A row's kind never changes once written.
CREATE OR REPLACE FUNCTION media_validate_hierarchy() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rule media_kinds%ROWTYPE;
  actual_parent_kind text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'media kind cannot change (% to %)', OLD.kind, NEW.kind
      USING ERRCODE = 'check_violation', CONSTRAINT = 'media_kind_immutable_check';
  END IF;

  SELECT * INTO rule FROM media_kinds WHERE code = NEW.kind;

  IF rule.parent_kind IS NULL THEN
    IF NEW.parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'a % cannot have a parent', NEW.kind
        USING ERRCODE = 'check_violation', CONSTRAINT = 'media_hierarchy_check';
    END IF;
  ELSE
    IF NEW.parent_id IS NULL THEN
      RAISE EXCEPTION 'a % needs a parent %', NEW.kind, rule.parent_kind
        USING ERRCODE = 'check_violation', CONSTRAINT = 'media_hierarchy_check';
    END IF;
    SELECT kind INTO actual_parent_kind FROM media WHERE id = NEW.parent_id;
    IF actual_parent_kind IS DISTINCT FROM rule.parent_kind THEN
      RAISE EXCEPTION 'the parent of a % must be a %, not %', NEW.kind, rule.parent_kind, actual_parent_kind
        USING ERRCODE = 'check_violation', CONSTRAINT = 'media_hierarchy_check';
    END IF;
  END IF;

  IF (rule.addressed_by = 'slug') <> (NEW.slug IS NOT NULL) THEN
    RAISE EXCEPTION 'a % % have a slug', NEW.kind,
      CASE WHEN rule.addressed_by = 'slug' THEN 'must' ELSE 'cannot' END
      USING ERRCODE = 'check_violation', CONSTRAINT = 'media_slug_presence_check';
  END IF;

  IF NEW.disc_number IS NOT NULL AND NEW.kind <> 'track' THEN
    RAISE EXCEPTION 'only tracks have disc numbers'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'media_disc_number_check';
  END IF;

  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "media_validate_hierarchy" BEFORE INSERT OR UPDATE OF kind, parent_id, slug, disc_number ON "media" FOR EACH ROW EXECUTE FUNCTION media_validate_hierarchy();--> statement-breakpoint

INSERT INTO "media_kinds" ("code", "label", "label_plural", "parent_kind", "addressed_by", "is_top_level", "allowed_statuses", "tracks_progress", "consumption_verb", "sort_order") VALUES
  ('film',    'Film',    'Films',    NULL,     'slug',     true,  '{completed}',                            false, 'watch',  1),
  ('series',  'Series',  'Series',   NULL,     'slug',     true,  '{in_progress,completed,paused,dropped}', true,  'watch',  2),
  ('season',  'Season',  'Seasons',  'series', 'position', false, '{in_progress,completed,paused,dropped}', true,  'watch',  3),
  ('episode', 'Episode', 'Episodes', 'season', 'position', false, '{completed}',                            false, 'watch',  4),
  ('album',   'Album',   'Albums',   NULL,     'slug',     true,  '{completed}',                            false, 'listen', 5),
  ('track',   'Track',   'Tracks',   'album',  'slug',     false, '{completed}',                            false, 'listen', 6);--> statement-breakpoint

INSERT INTO "genres" ("slug", "name", "type", "applies_to") VALUES
  ('action', 'Action', 'genre', '{film,series}'),
  ('adventure', 'Adventure', 'genre', '{film,series}'),
  ('comedy', 'Comedy', 'genre', '{film,series}'),
  ('crime', 'Crime', 'genre', '{film,series}'),
  ('drama', 'Drama', 'genre', '{film,series}'),
  ('family', 'Family', 'genre', '{film,series}'),
  ('fantasy', 'Fantasy', 'genre', '{film,series}'),
  ('history', 'History', 'genre', '{film,series}'),
  ('horror', 'Horror', 'genre', '{film,series}'),
  ('musical', 'Musical', 'genre', '{film,series}'),
  ('mystery', 'Mystery', 'genre', '{film,series}'),
  ('romance', 'Romance', 'genre', '{film,series}'),
  ('science-fiction', 'Science Fiction', 'genre', '{film,series}'),
  ('thriller', 'Thriller', 'genre', '{film,series}'),
  ('war', 'War', 'genre', '{film,series}'),
  ('western', 'Western', 'genre', '{film,series}'),
  ('slice-of-life', 'Slice of Life', 'genre', '{film,series}'),
  ('sports', 'Sports', 'genre', '{film,series}'),
  ('rock', 'Rock', 'genre', '{album,track}'),
  ('alternative', 'Alternative', 'genre', '{album,track}'),
  ('indie', 'Indie', 'genre', '{album,track}'),
  ('pop', 'Pop', 'genre', '{album,track}'),
  ('hip-hop', 'Hip-Hop', 'genre', '{album,track}'),
  ('r-and-b', 'R&B', 'genre', '{album,track}'),
  ('soul', 'Soul', 'genre', '{album,track}'),
  ('jazz', 'Jazz', 'genre', '{album,track}'),
  ('electronic', 'Electronic', 'genre', '{album,track}'),
  ('ambient', 'Ambient', 'genre', '{album,track}'),
  ('classical', 'Classical', 'genre', '{album,track}'),
  ('folk', 'Folk', 'genre', '{album,track}'),
  ('country', 'Country', 'genre', '{album,track}'),
  ('metal', 'Metal', 'genre', '{album,track}'),
  ('punk', 'Punk', 'genre', '{album,track}'),
  ('blues', 'Blues', 'genre', '{album,track}'),
  ('funk', 'Funk', 'genre', '{album,track}'),
  ('experimental', 'Experimental', 'genre', '{album,track}'),
  ('art-rock', 'Art Rock', 'genre', '{album,track}'),
  ('anime', 'Anime', 'format', '{film,series}'),
  ('animation', 'Animation', 'format', '{film,series}'),
  ('documentary', 'Documentary', 'format', '{film,series}'),
  ('short', 'Short', 'format', '{film}'),
  ('miniseries', 'Miniseries', 'format', '{series}'),
  ('soundtrack', 'Soundtrack', 'format', '{album}'),
  ('ep', 'EP', 'format', '{album}'),
  ('single', 'Single', 'format', '{album}'),
  ('live', 'Live', 'format', '{album}'),
  ('compilation', 'Compilation', 'format', '{album}');
