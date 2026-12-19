import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const privacySchema = pgSchema("privacy");

/** One record per export or erasure request (FR-PRIV-05). Staff see counts and status only. */
export const requests = privacySchema.table(
  "requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // identity.users.id (no cross-schema foreign key, DEC-02)
    userId: uuid("user_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("open"),
    step: text("step").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    /** requested_at + 30 days (PDPO, FR-PRIV-03/04). */
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    graceUntil: timestamp("grace_until", { withTimezone: true }),
    meta: jsonb("meta").notNull().default({}),
    rejectedReason: text("rejected_reason"),
  },
  (t) => [
    check("requests_kind_check", sql`${t.kind} in ('export', 'erasure')`),
    check("requests_status_check", sql`${t.status} in ('open', 'in_progress', 'done', 'rejected', 'cancelled')`),
    index("requests_user_kind_status_idx").on(t.userId, t.kind, t.status),
    index("requests_status_due_idx").on(t.status, t.dueAt),
    // At most one live export and one live erasure per user.
    uniqueIndex("requests_one_open_per_kind_idx")
      .on(t.userId, t.kind)
      .where(sql`${t.status} in ('open', 'in_progress')`),
  ],
);

/** A generated export archive in object storage; removed when `expires_at` passes. */
export const exportFiles = privacySchema.table("export_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  // privacy.requests.id
  requestId: uuid("request_id").notNull(),
  storageKey: text("storage_key").notNull(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Per-module progress of one erasure request (T-PRIV-03 step 4c). `report` holds counts only. Rows are written
 * by `privacy.reportEraseDone`; `status` is `done` or `failed`.
 */
export const eraseProgress = privacySchema.table(
  "erase_progress",
  {
    // privacy.requests.id
    requestId: uuid("request_id").notNull(),
    module: text("module").notNull(),
    status: text("status").notNull(),
    report: jsonb("report").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.requestId, t.module] }),
    check("erase_progress_status_check", sql`${t.status} in ('done', 'failed')`),
  ],
);
/** One row per daily retention run; `results` holds counts and errors per purge, never content (T-PRIV-05). */
export const retentionRuns = privacySchema.table("retention_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull(),
  results: jsonb("results").notNull(),
});
