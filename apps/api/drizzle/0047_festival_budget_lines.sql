CREATE TABLE "budgeting"."festival_budget_lines" (
	"festival_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"limit_paisa" bigint NOT NULL,
	CONSTRAINT "festival_budget_lines_festival_id_category_id_pk" PRIMARY KEY("festival_id","category_id")
);
--> statement-breakpoint
ALTER TABLE "budgeting"."festival_budget_lines" ADD CONSTRAINT "festival_budget_lines_festival_id_festival_budgets_id_fk" FOREIGN KEY ("festival_id") REFERENCES "budgeting"."festival_budgets"("id") ON DELETE cascade ON UPDATE no action;