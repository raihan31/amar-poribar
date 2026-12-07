import type { NudgeReply, NudgeState } from "@amar-poribar/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const commsSchema = pgSchema("comms");

// No cross-schema foreign keys (DEC-02): user and family ids are plain uuids.
// Ids of messages, nudges, calls and media are UUID v7 supplied by the application (no default).

/** Family group chat ("সবাই") and 1:1 chats (FR-CHAT-01). */
export const conversations = commsSchema.table(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // families.families.id
    familyId: uuid("family_id").notNull(),
    kind: text("kind").notNull(),
    /** For `direct`: the two user ids sorted and joined with `:`. */
    directKey: text("direct_key"),
    title: text("title"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("conversations_kind_check", sql`${t.kind} in ('group', 'direct')`),
    uniqueIndex("conversations_family_group_uidx")
      .on(t.familyId, t.kind)
      .where(sql`${t.kind} = 'group'`),
    uniqueIndex("conversations_family_direct_uidx")
      .on(t.familyId, t.directKey)
      .where(sql`${t.directKey} is not null`),
  ],
);

export const conversationMembers = commsSchema.table(
  "conversation_members",
  {
    conversationId: uuid("conversation_id").notNull(),
    // identity.users.id
    userId: uuid("user_id").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true }),
    lastReadMessageId: uuid("last_read_message_id"),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] }), index("conversation_members_user_idx").on(t.userId)],
);

export const messages = commsSchema.table(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id").notNull(),
    /** Client-generated id for idempotent sends. */
    clientId: uuid("client_id").notNull(),
    senderId: uuid("sender_id"),
    kind: text("kind").notNull(),
    body: text("body"),
    mediaId: uuid("media_id"),
    meta: jsonb("meta").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    check("messages_kind_check", sql`${t.kind} in ('text', 'voice', 'video', 'system')`),
    check(
      "messages_text_body_check",
      sql`${t.kind} <> 'text' or (${t.deletedAt} is not null and ${t.body} is null)
        or (${t.deletedAt} is null and ${t.body} is not null and char_length(${t.body}) <= 2000)`,
    ),
    uniqueIndex("messages_conversation_client_uidx").on(t.conversationId, t.clientId),
    uniqueIndex("messages_conversation_dedupe_uidx")
      .on(t.conversationId, sql`(${t.meta}->>'dedupe')`)
      .where(sql`(${t.meta}->>'dedupe') is not null`),
    index("messages_conversation_id_idx").on(t.conversationId, t.id.desc()),
  ],
);

/** First live delivery of a message to a recipient (FR-CHAT-03). */
export const messageDelivery = commsSchema.table(
  "message_delivery",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

/** Voice notes, video messages and thumbnails (FR-VNOTE-02). */
export const media = commsSchema.table(
  "media",
  {
    id: uuid("id").primaryKey(),
    familyId: uuid("family_id").notNull(),
    kind: text("kind").notNull(),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    durationMs: integer("duration_ms"),
    ownerId: uuid("owner_id").notNull(),
    conversationId: uuid("conversation_id"),
    clientId: uuid("client_id"),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    check("media_kind_check", sql`${t.kind} in ('voice', 'video', 'video_thumb')`),
    check("media_status_check", sql`${t.status} in ('pending', 'ready', 'deleted')`),
    index("media_status_expires_idx").on(t.status, t.expiresAt),
  ],
);

/** Server-side buzz phrase catalogue (FR-NUDGE-01). */
export const nudgePhrases = commsSchema.table("nudge_phrases", {
  id: text("id").primaryKey(),
  textBn: text("text_bn").notNull(),
  textEn: text("text_en").notNull(),
  sort: integer("sort").notNull(),
  active: boolean("active").notNull().default(true),
});

/** Buzzes (FR-NUDGE-01). */
export const nudges = commsSchema.table(
  "nudges",
  {
    id: uuid("id").primaryKey(),
    familyId: uuid("family_id").notNull(),
    senderId: uuid("sender_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    phraseId: text("phrase_id").notNull(),
    intensity: text("intensity").notNull(),
    state: text("state").$type<NudgeState>().notNull().default("sent"),
    reply: text("reply").$type<NudgeReply>(),
    source: text("source").notNull().default("manual"),
    sourceRef: text("source_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    seenAt: timestamp("seen_at", { withTimezone: true }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
  },
  (t) => [
    check("nudges_intensity_check", sql`${t.intensity} in ('soft', 'medium', 'strong')`),
    check("nudges_state_check", sql`${t.state} in ('sent', 'delivered', 'seen', 'replied')`),
    check("nudges_reply_check", sql`${t.reply} in ('coming', 'later', 'call')`),
    index("nudges_recipient_created_idx").on(t.recipientId, t.createdAt.desc()),
    index("nudges_sender_recipient_created_idx").on(t.senderId, t.recipientId, t.createdAt.desc()),
  ],
);

/** Call records, kept 90 days; no call media is stored (FR-VIDEO-07). */
export const callSessions = commsSchema.table(
  "call_sessions",
  {
    id: uuid("id").primaryKey(),
    familyId: uuid("family_id").notNull(),
    initiatorId: uuid("initiator_id").notNull(),
    mode: text("mode").notNull().default("video"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    outcome: text("outcome"),
  },
  (t) => [
    check(
      "call_sessions_outcome_check",
      sql`${t.outcome} in ('completed', 'missed', 'declined', 'busy', 'failed', 'cancelled')`,
    ),
  ],
);

export const callParticipants = commsSchema.table(
  "call_participants",
  {
    callId: uuid("call_id").notNull(),
    userId: uuid("user_id").notNull(),
    state: text("state").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    leftAt: timestamp("left_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.callId, t.userId] }),
    check(
      "call_participants_state_check",
      sql`${t.state} in ('invited', 'ringing', 'joined', 'declined', 'missed', 'left')`,
    ),
    index("call_participants_user_state_idx").on(t.userId, t.state),
  ],
);

/** One row per finished one-off maintenance job, e.g. the conversation backfill (T-COMM-03). */
export const jobState = commsSchema.table("job_state", {
  name: text("name").primaryKey(),
  doneAt: timestamp("done_at", { withTimezone: true }).notNull(),
});

/**
 * Presence (T-COMM-12, DEC-15): when each user was last connected. `online` is set on the first socket and cleared
 * on the debounced disconnect; exact times never leave the server (only `lastSeenBucket` words).
 */
export const presenceSeen = commsSchema.table("presence_seen", {
  // identity.users.id
  userId: uuid("user_id").primaryKey(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  online: boolean("online").notNull().default(false),
});
