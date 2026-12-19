ALTER TABLE "ledger"."transactions" ADD COLUMN "split_group_id" uuid;--> statement-breakpoint
CREATE INDEX "txn_family_split_idx" ON "ledger"."transactions" USING btree ("family_id","split_group_id");