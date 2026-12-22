CREATE TABLE IF NOT EXISTS "ledger"."purge_marks" (
	"family_id" uuid PRIMARY KEY NOT NULL,
	"purged_through_seq" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
