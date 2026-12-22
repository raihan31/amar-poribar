CREATE TABLE "comms"."message_delivery" (
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"delivered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "message_delivery_message_id_user_id_pk" PRIMARY KEY("message_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "comms"."messages" DROP CONSTRAINT "messages_text_body_check";--> statement-breakpoint
ALTER TABLE "comms"."conversation_members" ADD COLUMN "last_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comms"."message_delivery" ADD CONSTRAINT "message_delivery_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "comms"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
UPDATE "comms"."messages" SET "body" = NULL WHERE "kind" = 'text' AND "deleted_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "comms"."messages" ADD CONSTRAINT "messages_text_body_check" CHECK ("comms"."messages"."kind" <> 'text' or ("comms"."messages"."deleted_at" is not null and "comms"."messages"."body" is null)
        or ("comms"."messages"."deleted_at" is null and "comms"."messages"."body" is not null and char_length("comms"."messages"."body") <= 2000));