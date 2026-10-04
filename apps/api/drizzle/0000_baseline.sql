-- Baseline: extensions and shared functions used by every later migration.
-- Requires PostgreSQL 18+ (native uuidv7()).

CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint

-- Fail fast on servers without uuidv7() instead of failing on the first table.
DO $$
BEGIN
  IF current_setting('server_version_num')::int < 180000 THEN
    RAISE EXCEPTION 'Cue requires PostgreSQL 18 or newer (found %)', current_setting('server_version');
  END IF;
END
$$;
--> statement-breakpoint

-- BEFORE UPDATE trigger function keeping updated_at current.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
