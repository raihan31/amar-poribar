import { sql } from "drizzle-orm";
import { bigint, boolean, check, integer, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const billingSchema = pgSchema("billing");

/** The plan catalogue (FR-BILL-01). Editable by staff, so limits live in data, not code. Prices are integer paisa. */
export const plans = billingSchema.table("plans", {
  id: text("id").primaryKey(),
  nameBn: text("name_bn").notNull(),
  nameEn: text("name_en").notNull(),
  priceMonthPaisa: bigint("price_month_paisa", { mode: "number" }).notNull(),
  priceYearPaisa: bigint("price_year_paisa", { mode: "number" }),
  currency: text("currency").notNull().default("BDT"),
  sort: integer("sort").notNull(),
  active: boolean("active").notNull().default(true),
});

/** One row per plan and limit key. Numeric keys use `int_value` (null = unlimited), flags use `bool_value`. */
export const planLimits = billingSchema.table(
  "plan_limits",
  {
    // billing.plans.id
    planId: text("plan_id").notNull(),
    key: text("key").notNull(),
    intValue: integer("int_value"),
    boolValue: boolean("bool_value"),
  },
  (t) => [primaryKey({ columns: [t.planId, t.key] })],
);

/** Staff-set quota overrides per family (T-ADM-08 writes them). Null columns mean "use the plan value". */
export const familyOverrides = billingSchema.table("family_overrides", {
  familyId: uuid("family_id").primaryKey(),
  aiEntriesMonth: integer("ai_entries_month"),
  membersMax: integer("members_max"),
  reason: text("reason").notNull(),
  setBy: uuid("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One subscription per family (FR-BILL-02). `state` is moved by payments (T-BILL-06) and the sweep (T-BILL-07). */
export const subscriptions = billingSchema.table(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().unique(),
    planId: text("plan_id").notNull(),
    interval: text("interval").notNull(),
    state: text("state").notNull(),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    graceUntil: timestamp("grace_until", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("subscriptions_interval_check", sql`${t.interval} in ('month', 'year')`),
    check("subscriptions_state_check", sql`${t.state} in ('active', 'past_due', 'canceled_at_period_end', 'expired')`),
  ],
);

/** A checkout attempt at a wallet provider. Money amounts are integer paisa. */
export const payments = billingSchema.table(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull(),
    subscriptionId: uuid("subscription_id"),
    planId: text("plan_id").notNull(),
    interval: text("interval").notNull(),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull(),
    checkoutUrl: text("checkout_url").notNull().default(""),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "payments_status_check",
      sql`${t.status} in ('created', 'pending', 'paid', 'failed', 'cancelled', 'expired')`,
    ),
    check("payments_interval_check", sql`${t.interval} in ('month', 'year')`),
  ],
);

/** Invoice numbers `APB-{yyyy}-{seq 6 digits}` come from `billing.invoice_seq`. One invoice per payment. */
export const invoiceSeq = billingSchema.sequence("invoice_seq");

export const invoices = billingSchema.table("invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  number: text("number").notNull().unique(),
  familyId: uuid("family_id").notNull(),
  paymentId: uuid("payment_id").notNull().unique(),
  planId: text("plan_id").notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
  status: text("status").notNull().default("paid"),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per provider event already handled (T-BILL-06). The primary key makes webhook replays idempotent. */
export const webhookEvents = billingSchema.table(
  "webhook_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    payloadHash: text("payload_hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);
