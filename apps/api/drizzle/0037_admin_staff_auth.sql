CREATE TABLE "admin"."staff_login_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"staff_id" uuid NOT NULL,
	"setup" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "admin"."staff_invites" ADD COLUMN "name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."staff_users" ADD COLUMN "last_totp_step" bigint;--> statement-breakpoint
CREATE INDEX "staff_login_challenges_staff_idx" ON "admin"."staff_login_challenges" USING btree ("staff_id");