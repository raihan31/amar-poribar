CREATE TABLE IF NOT EXISTS "notifications"."job_state" (
	"name" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL
);
