CREATE TABLE "recurring"."recurring_skips" (
	"template_id" uuid NOT NULL,
	"month" text NOT NULL,
	"skipped_by" uuid NOT NULL,
	"skipped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_skips_template_id_month_pk" PRIMARY KEY("template_id","month")
);
--> statement-breakpoint
ALTER TABLE "recurring"."recurring_skips" ADD CONSTRAINT "recurring_skips_template_id_recurring_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "recurring"."recurring_templates"("id") ON DELETE cascade ON UPDATE no action;