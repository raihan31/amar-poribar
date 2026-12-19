CREATE TABLE IF NOT EXISTS "privacy"."erase_progress" (
	"request_id" uuid NOT NULL,
	"module" text NOT NULL,
	"status" text NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "erase_progress_request_id_module_pk" PRIMARY KEY("request_id","module"),
	CONSTRAINT "erase_progress_status_check" CHECK ("privacy"."erase_progress"."status" in ('done', 'failed'))
);
