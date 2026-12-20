CREATE TABLE "lending"."dhar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"person_name" text NOT NULL,
	"person_phone" text,
	"amount_paisa" bigint NOT NULL,
	"date" date NOT NULL,
	"due_date" date,
	"note" text,
	"is_private" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dhar_direction_check" CHECK ("lending"."dhar"."direction" in ('to_receive', 'to_give')),
	CONSTRAINT "dhar_person_name_len_check" CHECK (length("lending"."dhar"."person_name") between 1 and 60),
	CONSTRAINT "dhar_amount_check" CHECK ("lending"."dhar"."amount_paisa" > 0),
	CONSTRAINT "dhar_note_len_check" CHECK ("lending"."dhar"."note" is null or length("lending"."dhar"."note") <= 200)
);
--> statement-breakpoint
CREATE INDEX "dhar_family_settled_due_idx" ON "lending"."dhar" USING btree ("family_id","settled_at","due_date");