CREATE TABLE IF NOT EXISTS "comms"."presence_seen" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"online" boolean DEFAULT false NOT NULL
);
