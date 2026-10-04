CREATE TABLE "backlog_items" (
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"position" text COLLATE "C" NOT NULL,
	"note" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backlog_items_user_id_media_id_pk" PRIMARY KEY("user_id","media_id"),
	CONSTRAINT "backlog_items_position_check" CHECK ("backlog_items"."position" ~ '^[0-9A-Za-z]{1,64}$'),
	CONSTRAINT "backlog_items_note_check" CHECK (char_length("backlog_items"."note") BETWEEN 1 AND 280)
);
--> statement-breakpoint
CREATE TABLE "diary_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"consumed_on" date NOT NULL,
	"is_repeat" boolean DEFAULT false NOT NULL,
	"rating" smallint,
	"liked" boolean DEFAULT false NOT NULL,
	"note" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diary_entries_rating_check" CHECK ("diary_entries"."rating" BETWEEN 1 AND 100),
	CONSTRAINT "diary_entries_note_check" CHECK (char_length("diary_entries"."note") BETWEEN 1 AND 500),
	CONSTRAINT "diary_entries_source_check" CHECK ("diary_entries"."source" IN ('manual', 'import', 'scrobble')),
	CONSTRAINT "diary_entries_date_check" CHECK ("diary_entries"."consumed_on" >= DATE '1900-01-01')
);
--> statement-breakpoint
CREATE TABLE "media_stats" (
	"media_id" uuid PRIMARY KEY NOT NULL,
	"rating_count" integer DEFAULT 0 NOT NULL,
	"rating_sum" bigint DEFAULT 0 NOT NULL,
	"rating_histogram" integer[] DEFAULT ARRAY[0,0,0,0,0,0,0,0,0,0] NOT NULL,
	"completed_count" integer DEFAULT 0 NOT NULL,
	"in_progress_count" integer DEFAULT 0 NOT NULL,
	"backlog_count" integer DEFAULT 0 NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_stats_counts_check" CHECK ("media_stats"."rating_count" >= 0 AND "media_stats"."rating_sum" >= 0 AND "media_stats"."completed_count" >= 0
        AND "media_stats"."in_progress_count" >= 0 AND "media_stats"."backlog_count" >= 0 AND "media_stats"."like_count" >= 0),
	CONSTRAINT "media_stats_histogram_check" CHECK (array_length("media_stats"."rating_histogram", 1) = 10)
);
--> statement-breakpoint
CREATE TABLE "user_media" (
	"user_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"status" text,
	"rating" smallint,
	"liked" boolean DEFAULT false NOT NULL,
	"completion_count" integer DEFAULT 0 NOT NULL,
	"progress_count" integer DEFAULT 0 NOT NULL,
	"first_completed_on" date,
	"last_completed_on" date,
	"rated_at" timestamp with time zone,
	"status_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_media_user_id_media_id_pk" PRIMARY KEY("user_id","media_id"),
	CONSTRAINT "user_media_status_check" CHECK ("user_media"."status" IN ('in_progress', 'completed', 'paused', 'dropped')),
	CONSTRAINT "user_media_rating_check" CHECK ("user_media"."rating" BETWEEN 1 AND 100),
	CONSTRAINT "user_media_not_empty_check" CHECK ("user_media"."status" IS NOT NULL OR "user_media"."rating" IS NOT NULL OR "user_media"."liked"),
	CONSTRAINT "user_media_rated_at_check" CHECK (("user_media"."rating" IS NULL) = ("user_media"."rated_at" IS NULL)),
	CONSTRAINT "user_media_status_changed_at_check" CHECK (("user_media"."status" IS NULL) = ("user_media"."status_changed_at" IS NULL)),
	CONSTRAINT "user_media_counts_check" CHECK ("user_media"."completion_count" >= 0 AND "user_media"."progress_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "backlog_items" ADD CONSTRAINT "backlog_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backlog_items" ADD CONSTRAINT "backlog_items_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_stats" ADD CONSTRAINT "media_stats_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_media" ADD CONSTRAINT "user_media_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_media" ADD CONSTRAINT "user_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backlog_items_position_idx" ON "backlog_items" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "backlog_items_added_idx" ON "backlog_items" USING btree ("user_id","added_at" DESC NULLS LAST,"media_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "backlog_items_media_idx" ON "backlog_items" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "diary_entries_user_idx" ON "diary_entries" USING btree ("user_id","consumed_on" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "diary_entries_user_media_idx" ON "diary_entries" USING btree ("user_id","media_id","consumed_on");--> statement-breakpoint
CREATE INDEX "diary_entries_media_idx" ON "diary_entries" USING btree ("media_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "user_media_media_idx" ON "user_media" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "user_media_user_idx" ON "user_media" USING btree ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "user_media_rated_idx" ON "user_media" USING btree ("user_id","rated_at" DESC NULLS LAST,"media_id" DESC NULLS LAST) WHERE "user_media"."rating" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "user_media_rating_idx" ON "user_media" USING btree ("user_id","rating" DESC NULLS LAST,"rated_at" DESC NULLS LAST,"media_id" DESC NULLS LAST) WHERE "user_media"."rating" IS NOT NULL;--> statement-breakpoint
-- Hand-written below: drizzle-kit does not model triggers or column collations.
-- (`backlog_items.position` above is declared COLLATE "C": fractional-index keys compare bytewise.)
CREATE TRIGGER "user_media_set_updated_at" BEFORE UPDATE ON "user_media" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER "diary_entries_set_updated_at" BEFORE UPDATE ON "diary_entries" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- The status a user gives a work must be one its kind accepts (`media_kinds.allowed_statuses`):
-- a film is only ever "completed", a series may also be in progress, paused or dropped.
CREATE FUNCTION user_media_validate_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM media m JOIN media_kinds k ON k.code = m.kind
    WHERE m.id = NEW.media_id AND NEW.status = ANY (k.allowed_statuses)
  ) THEN
    RAISE EXCEPTION 'status % is not allowed for this kind of media', NEW.status
      USING ERRCODE = '23514', CONSTRAINT = 'user_media_status_allowed';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "user_media_validate_status" BEFORE INSERT OR UPDATE OF status, media_id ON "user_media" FOR EACH ROW EXECUTE FUNCTION user_media_validate_status();