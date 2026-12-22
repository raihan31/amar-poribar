CREATE TABLE IF NOT EXISTS "comms"."call_participants" (
	"call_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" text NOT NULL,
	"joined_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	CONSTRAINT "call_participants_call_id_user_id_pk" PRIMARY KEY("call_id","user_id"),
	CONSTRAINT "call_participants_state_check" CHECK ("comms"."call_participants"."state" in ('invited', 'ringing', 'joined', 'declined', 'missed', 'left'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."call_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"family_id" uuid NOT NULL,
	"initiator_id" uuid NOT NULL,
	"mode" text DEFAULT 'video' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "call_sessions_outcome_check" CHECK ("comms"."call_sessions"."outcome" in ('completed', 'missed', 'declined', 'busy', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."conversation_members" (
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"last_read_message_id" uuid,
	CONSTRAINT "conversation_members_conversation_id_user_id_pk" PRIMARY KEY("conversation_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"direct_key" text,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_kind_check" CHECK ("comms"."conversations"."kind" in ('group', 'direct'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"family_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"duration_ms" integer,
	"owner_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "media_kind_check" CHECK ("comms"."media"."kind" in ('voice', 'video', 'video_thumb')),
	CONSTRAINT "media_status_check" CHECK ("comms"."media"."status" in ('pending', 'ready', 'deleted'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"sender_id" uuid,
	"kind" text NOT NULL,
	"body" text,
	"media_id" uuid,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "messages_kind_check" CHECK ("comms"."messages"."kind" in ('text', 'voice', 'video', 'system')),
	CONSTRAINT "messages_text_body_check" CHECK ("comms"."messages"."kind" <> 'text' or ("comms"."messages"."body" is not null and char_length("comms"."messages"."body") <= 2000))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."nudge_phrases" (
	"id" text PRIMARY KEY NOT NULL,
	"text_bn" text NOT NULL,
	"text_en" text NOT NULL,
	"sort" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comms"."nudges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"family_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"phrase_id" text NOT NULL,
	"intensity" text NOT NULL,
	"state" text DEFAULT 'sent' NOT NULL,
	"reply" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"replied_at" timestamp with time zone,
	CONSTRAINT "nudges_intensity_check" CHECK ("comms"."nudges"."intensity" in ('soft', 'medium', 'strong')),
	CONSTRAINT "nudges_state_check" CHECK ("comms"."nudges"."state" in ('sent', 'delivered', 'seen', 'replied')),
	CONSTRAINT "nudges_reply_check" CHECK ("comms"."nudges"."reply" in ('coming', 'later', 'call'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "call_participants_user_state_idx" ON "comms"."call_participants" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversation_members_user_idx" ON "comms"."conversation_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversations_family_group_uidx" ON "comms"."conversations" USING btree ("family_id","kind") WHERE "comms"."conversations"."kind" = 'group';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversations_family_direct_uidx" ON "comms"."conversations" USING btree ("family_id","direct_key") WHERE "comms"."conversations"."direct_key" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_status_expires_idx" ON "comms"."media" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "messages_conversation_client_uidx" ON "comms"."messages" USING btree ("conversation_id","client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_conversation_id_idx" ON "comms"."messages" USING btree ("conversation_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nudges_recipient_created_idx" ON "comms"."nudges" USING btree ("recipient_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nudges_sender_recipient_created_idx" ON "comms"."nudges" USING btree ("sender_id","recipient_id","created_at" DESC NULLS LAST);