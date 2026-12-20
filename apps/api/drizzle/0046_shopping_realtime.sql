ALTER TABLE "shopping"."items" ADD COLUMN IF NOT EXISTS "field_updated_at" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "items_list_updated_idx" ON "shopping"."items" USING btree ("list_id","updated_at");
