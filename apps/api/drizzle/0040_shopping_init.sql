CREATE TABLE "shopping"."items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list_id" uuid NOT NULL,
	"name" text NOT NULL,
	"qty_text" text,
	"est_price_paisa" bigint,
	"added_by" uuid NOT NULL,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	"position" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "items_name_len_check" CHECK (length("shopping"."items"."name") between 1 and 80),
	CONSTRAINT "items_qty_len_check" CHECK ("shopping"."items"."qty_text" is null or length("shopping"."items"."qty_text") <= 30),
	CONSTRAINT "items_price_check" CHECK ("shopping"."items"."est_price_paisa" is null or "shopping"."items"."est_price_paisa" >= 0)
);
--> statement-breakpoint
CREATE TABLE "shopping"."lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "items_list_position_idx" ON "shopping"."items" USING btree ("list_id","position");--> statement-breakpoint
CREATE INDEX "lists_family_idx" ON "shopping"."lists" USING btree ("family_id");