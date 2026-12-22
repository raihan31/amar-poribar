CREATE TABLE "ai"."ai_usage_daily" (
	"family_id" uuid NOT NULL,
	"day" date NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_daily_family_id_day_pk" PRIMARY KEY("family_id","day")
);
