import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const shoppingSchema = pgSchema("shopping");

// No cross-schema foreign keys (DEC-02): family and user ids are plain uuids.

/** A family's shopping list; the default `বাজার` list is created lazily on first read (FR-SHOP-01). */
export const lists = shoppingSchema.table(
  "lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // families.families.id
    familyId: uuid("family_id").notNull(),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // identity.users.id
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lists_family_idx").on(t.familyId)],
);

export const items = shoppingSchema.table(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id").notNull(),
    name: text("name").notNull(),
    qtyText: text("qty_text"),
    estPricePaisa: bigint("est_price_paisa", { mode: "number" }),
    addedBy: uuid("added_by").notNull(),
    checkedBy: uuid("checked_by"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    position: integer("position").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    // ISO time of the last accepted edit per field (name, qtyText, estPricePaisa, position, checked); DEC-14.
    fieldUpdatedAt: jsonb("field_updated_at").$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    index("items_list_position_idx").on(t.listId, t.position),
    index("items_list_updated_idx").on(t.listId, t.updatedAt),
    check("items_name_len_check", sql`length(${t.name}) between 1 and 80`),
    check("items_qty_len_check", sql`${t.qtyText} is null or length(${t.qtyText}) <= 30`),
    check("items_price_check", sql`${t.estPricePaisa} is null or ${t.estPricePaisa} >= 0`),
  ],
);
