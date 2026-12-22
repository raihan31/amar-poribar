import { sql } from "drizzle-orm";
import { bigint, check, boolean, integer, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const recurringSchema = pgSchema("recurring");

/** Monthly template that produces a draft each month for the user to confirm (FR-TXN-06). */
export const recurringTemplates = recurringSchema.table("recurring_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  // families.families.id (no cross-schema foreign key, DEC-02)
  familyId: uuid("family_id").notNull(),
  name: text("name").notNull(),
  type: text("type", { enum: ["expense", "income", "transfer"] })
    .notNull()
    .default("expense"),
  amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
  // ledger.categories.id and ledger.accounts.id, checked through `ledger.assertRefs`
  categoryId: uuid("category_id"),
  accountId: uuid("account_id"),
  dayOfMonth: integer("day_of_month").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on"),
  remindDaysBefore: integer("remind_days_before").notNull().default(2),
  active: boolean("active").notNull().default(true),
  /** Last month (YYYY-MM) whose draft was confirmed; stops the same month being recorded twice. */
  lastConfirmedMonth: text("last_confirmed_month"),
  // identity.users.id
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A month the family chose to skip for a template; skipped months are not due and not reminded (FR-REC-02). */
export const recurringSkips = recurringSchema.table(
  "recurring_skips",
  {
    templateId: uuid("template_id")
      .notNull()
      .references(() => recurringTemplates.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    // identity.users.id
    skippedBy: uuid("skipped_by").notNull(),
    skippedAt: timestamp("skipped_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.templateId, t.month] })],
);

/** One bill reminder already sent for a template, month and kind; makes the daily job idempotent (FR-REC-03). */
export const remindersSent = recurringSchema.table(
  "reminders_sent",
  {
    templateId: uuid("template_id")
      .notNull()
      .references(() => recurringTemplates.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    kind: text("kind", { enum: ["before", "due"] }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.templateId, t.month, t.kind] }),
    check("reminders_sent_kind_check", sql`${t.kind} in ('before','due')`),
  ],
);
