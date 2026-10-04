-- Baseline: extensions and shared functions used by every later migration.
-- Requires PostgreSQL 16+ (18 has uuidv7() built in; older servers get an equivalent below).

CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint

-- Fail fast on servers older than the ones Rewatch is tested on, instead of failing on some later table.
DO $$
BEGIN
  IF current_setting('server_version_num')::int < 160000 THEN
    RAISE EXCEPTION 'Rewatch requires PostgreSQL 16 or newer (found %)', current_setting('server_version');
  END IF;
END
$$;
--> statement-breakpoint

-- PostgreSQL 18 has uuidv7() built in (and is what this function is skipped for). Older servers
-- get an equivalent: a 48-bit millisecond timestamp, then random bits, with the version (7) and
-- variant bits set, so ids still sort by creation time. On an upgrade to 18 the built-in one wins,
-- because pg_catalog is searched before public.
DO $do$
BEGIN
  IF to_regprocedure('uuidv7()') IS NULL THEN
    CREATE FUNCTION public.uuidv7() RETURNS uuid
    LANGUAGE sql VOLATILE PARALLEL SAFE AS $fn$
      SELECT encode(
        set_bit(
          set_bit(
            overlay(
              uuid_send(gen_random_uuid())
              PLACING substring(int8send((extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
              FROM 1 FOR 6
            ),
            52, 1
          ),
          53, 1
        ),
        'hex'
      )::uuid
    $fn$;
  END IF;
END
$do$;
--> statement-breakpoint

-- BEFORE UPDATE trigger function keeping updated_at current.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
