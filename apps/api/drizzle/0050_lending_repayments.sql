CREATE TABLE "lending"."dhar_repayments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dhar_id" uuid NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"note" text,
	"linked_transaction_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dhar_repayments_amount_check" CHECK ("lending"."dhar_repayments"."amount_paisa" > 0)
);
--> statement-breakpoint
CREATE INDEX "dhar_repayments_dhar_idx" ON "lending"."dhar_repayments" USING btree ("dhar_id");