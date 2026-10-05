-- A track has no cover of its own: it shows its album's. The importer now stores that cover on each
-- track; this gives the tracks that were imported before the same one.
UPDATE "media" AS "track"
SET "poster_url" = "album"."poster_url"
FROM "media" AS "album"
WHERE "track"."kind" = 'track'
	AND "track"."poster_url" IS NULL
	AND "track"."parent_id" = "album"."id"
	AND "album"."poster_url" IS NOT NULL;
