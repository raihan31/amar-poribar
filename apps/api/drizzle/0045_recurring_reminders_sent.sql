CREATE TABLE "recurring"."reminders_sent" (
	"template_id" uuid NOT NULL,
	"month" text NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_sent_template_id_month_kind_pk" PRIMARY KEY("template_id","month","kind"),
	CONSTRAINT "reminders_sent_kind_check" CHECK ("recurring"."reminders_sent"."kind" in ('before','due'))
);
--> statement-breakpoint
ALTER TABLE "recurring"."reminders_sent" ADD CONSTRAINT "reminders_sent_template_id_recurring_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "recurring"."recurring_templates"("id") ON DELETE cascade ON UPDATE no action;