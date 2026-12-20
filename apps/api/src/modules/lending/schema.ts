import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const lendingSchema = pgSchema("lending");

// No cross-schema foreign keys (DEC-02): family and user ids are plain uuids.

/** An informal loan ("dhar") recorded by a family member (FR-LEND-01). */
export const dhar = lendingSchema.table(
  "dhar",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // families.families.id
    familyId: uuid("family_id").notNull(),
    direction: text("direction").notNull(),
    personName: text("person_name").notNull(),
    personPhone: text("person_phone"),
    amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }),
    note: text("note"),
    isPrivate: boolean("is_private").notNull().default(false),
    // identity.users.id
    createdBy: uuid("created_by").notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("dhar_family_settled_due_idx").on(t.familyId, t.settledAt, t.dueDate),
    check("dhar_direction_check", sql`${t.direction} in ('to_receive', 'to_give')`),
    check("dhar_person_name_len_check", sql`length(${t.personName}) between 1 and 60`),
    check("dhar_amount_check", sql`${t.amountPaisa} > 0`),
    check("dhar_note_len_check", sql`${t.note} is null or length(${t.note}) <= 200`),
  ],
);
