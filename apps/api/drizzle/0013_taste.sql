CREATE TABLE "taste_feature_df" (
	"feature_type" text NOT NULL,
	"feature_id" text NOT NULL,
	"people" integer NOT NULL,
	CONSTRAINT "taste_feature_df_feature_type_feature_id_pk" PRIMARY KEY("feature_type","feature_id"),
	CONSTRAINT "taste_feature_df_type_check" CHECK ("taste_feature_df"."feature_type" IN ('kind', 'genre', 'format', 'decade', 'director', 'creator', 'actor', 'artist')),
	CONSTRAINT "taste_feature_df_people_check" CHECK ("taste_feature_df"."people" > 0)
);
--> statement-breakpoint
CREATE TABLE "taste_matches" (
	"user_a" uuid NOT NULL,
	"user_b" uuid NOT NULL,
	"score" smallint NOT NULL,
	"confidence" real NOT NULL,
	"co_rated" integer NOT NULL,
	"loved_together" integer NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taste_matches_user_a_user_b_pk" PRIMARY KEY("user_a","user_b"),
	CONSTRAINT "taste_matches_order_check" CHECK ("taste_matches"."user_a" < "taste_matches"."user_b"),
	CONSTRAINT "taste_matches_score_check" CHECK ("taste_matches"."score" BETWEEN 0 AND 100),
	CONSTRAINT "taste_matches_confidence_check" CHECK ("taste_matches"."confidence" BETWEEN 0 AND 1.0001),
	CONSTRAINT "taste_matches_counts_check" CHECK ("taste_matches"."co_rated" >= 0 AND "taste_matches"."loved_together" >= 0)
);
--> statement-breakpoint
CREATE TABLE "user_taste" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"titles" integer NOT NULL,
	"rated" integer NOT NULL,
	"rating_mean" real,
	"matches_computed_at" timestamp with time zone,
	CONSTRAINT "user_taste_counts_check" CHECK ("user_taste"."titles" >= 0 AND "user_taste"."rated" BETWEEN 0 AND "user_taste"."titles"),
	CONSTRAINT "user_taste_mean_check" CHECK (("user_taste"."rating_mean" IS NULL) = ("user_taste"."rated" = 0) AND ("user_taste"."rating_mean" IS NULL OR "user_taste"."rating_mean" BETWEEN 1 AND 100))
);
--> statement-breakpoint
CREATE TABLE "user_taste_features" (
	"user_id" uuid NOT NULL,
	"feature_type" text NOT NULL,
	"feature_id" text NOT NULL,
	"weight" real NOT NULL,
	"works" integer NOT NULL,
	"rated_count" integer NOT NULL,
	"rating_sum" integer NOT NULL,
	CONSTRAINT "user_taste_features_user_id_feature_type_feature_id_pk" PRIMARY KEY("user_id","feature_type","feature_id"),
	CONSTRAINT "user_taste_features_type_check" CHECK ("user_taste_features"."feature_type" IN ('kind', 'genre', 'format', 'decade', 'director', 'creator', 'actor', 'artist')),
	CONSTRAINT "user_taste_features_weight_check" CHECK ("user_taste_features"."weight" > 0 AND "user_taste_features"."weight" <= 1.0001),
	CONSTRAINT "user_taste_features_counts_check" CHECK ("user_taste_features"."works" > 0 AND "user_taste_features"."rated_count" BETWEEN 0 AND "user_taste_features"."works"
        AND "user_taste_features"."rating_sum" BETWEEN 0 AND 100 * "user_taste_features"."rated_count")
);
--> statement-breakpoint
ALTER TABLE "user_stats" ADD COLUMN "stats_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "taste_matches" ADD CONSTRAINT "taste_matches_user_a_users_id_fk" FOREIGN KEY ("user_a") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_matches" ADD CONSTRAINT "taste_matches_user_b_users_id_fk" FOREIGN KEY ("user_b") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_taste" ADD CONSTRAINT "user_taste_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_taste_features" ADD CONSTRAINT "user_taste_features_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "taste_matches_a_idx" ON "taste_matches" USING btree ("user_a","score" DESC NULLS LAST,"user_b");--> statement-breakpoint
CREATE INDEX "taste_matches_b_idx" ON "taste_matches" USING btree ("user_b","score" DESC NULLS LAST,"user_a");--> statement-breakpoint
CREATE INDEX "taste_matches_computed_idx" ON "taste_matches" USING btree ("computed_at");--> statement-breakpoint
CREATE INDEX "user_taste_computed_idx" ON "user_taste" USING btree ("computed_at");--> statement-breakpoint
CREATE INDEX "user_taste_features_feature_idx" ON "user_taste_features" USING btree ("feature_type","feature_id","weight" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "user_stats_changed_idx" ON "user_stats" USING btree ("stats_changed_at") WHERE "user_stats"."stats_changed_at" IS NOT NULL;--> statement-breakpoint

-- Hand-written. People who already have statistics are due a first taste profile: the refresh job
-- works out anyone whose statistics changed after their profile was last made, and they have none.
UPDATE user_stats s SET stats_changed_at = now()
WHERE EXISTS (
  SELECT 1 FROM user_feature_stats f WHERE f.user_id = s.user_id AND f.feature_type = 'total');
