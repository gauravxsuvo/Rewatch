CREATE TABLE "import_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"import_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"year" smallint,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"media_id" uuid,
	"reason" text,
	CONSTRAINT "import_items_state_check" CHECK ("import_items"."state" IN ('pending', 'done', 'not_found', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total" integer NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"imported" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"not_found" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "imports_source_check" CHECK ("imports"."source" IN ('letterboxd')),
	CONSTRAINT "imports_status_check" CHECK ("imports"."status" IN ('queued', 'running', 'done', 'failed', 'cancelled')),
	CONSTRAINT "imports_counts_check" CHECK ("imports"."total" > 0 AND "imports"."processed" BETWEEN 0 AND "imports"."total"
        AND "imports"."imported" >= 0 AND "imports"."added" >= 0 AND "imports"."not_found" >= 0 AND "imports"."failed" >= 0)
);
--> statement-breakpoint
ALTER TABLE "import_items" ADD CONSTRAINT "import_items_import_id_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_items" ADD CONSTRAINT "import_items_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_items_run_idx" ON "import_items" USING btree ("import_id","state","attempts","position");--> statement-breakpoint
CREATE INDEX "imports_user_idx" ON "imports" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "imports_open_key" ON "imports" USING btree ("user_id") WHERE "imports"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "media_film_title_key_idx" ON "media" USING btree (regexp_replace(lower(immutable_unaccent("title")), '[^a-z0-9]+', '', 'g')) WHERE "media"."kind" = 'film' AND "media"."parent_id" IS NULL;--> statement-breakpoint
CREATE INDEX "media_film_original_title_key_idx" ON "media" USING btree (regexp_replace(lower(immutable_unaccent("original_title")), '[^a-z0-9]+', '', 'g')) WHERE "media"."kind" = 'film' AND "media"."parent_id" IS NULL AND "media"."original_title" IS NOT NULL;