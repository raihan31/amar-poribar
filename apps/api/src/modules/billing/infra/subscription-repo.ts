import { and, desc, eq, gt, inArray, lte, or } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { outbox } from "../../../platform/events/outbox.schema.js";
import { invoices, payments, subscriptions } from "../schema.js";

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;

export async function getSubscription(db: Db, familyId: string): Promise<SubscriptionRow | null> {
  const rows = await db.select().from(subscriptions).where(eq(subscriptions.familyId, familyId)).limit(1);
  return rows[0] ?? null;
}

export async function markCanceled(db: Db, familyId: string, now: Date): Promise<void> {
  await db
    .update(subscriptions)
    .set({ state: "canceled_at_period_end", canceledAt: now, updatedAt: now })
    .where(eq(subscriptions.familyId, familyId));
}

export async function insertPayment(
  db: Db,
  row: Pick<
    PaymentRow,
    "familyId" | "planId" | "interval" | "provider" | "amountPaisa" | "currency" | "createdBy" | "subscriptionId"
  >,
  now: Date,
): Promise<PaymentRow> {
  const [created] = await db
    .insert(payments)
    .values({ ...row, status: "created", createdAt: now })
    .returning();
  if (!created) throw new Error("payment insert returned no row");
  return created;
}

export async function setPaymentPending(
  db: Db,
  id: string,
  providerRef: string,
  checkoutUrl: string,
): Promise<PaymentRow> {
  const [row] = await db
    .update(payments)
    .set({ status: "pending", providerRef, checkoutUrl })
    .where(eq(payments.id, id))
    .returning();
  if (!row) throw new Error("payment vanished");
  return row;
}

export async function setPaymentFailed(db: Db, id: string): Promise<void> {
  await db.update(payments).set({ status: "failed" }).where(eq(payments.id, id));
}

export async function getPayment(db: Db, id: string): Promise<PaymentRow | null> {
  const rows = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function listInvoices(db: Db, familyId: string): Promise<InvoiceRow[]> {
  return db.select().from(invoices).where(eq(invoices.familyId, familyId)).orderBy(desc(invoices.issuedAt));
}

/** Subscriptions with a time-driven step due at `now` (period end, grace end), or a reminder due within 3 days. */
export async function listSweepCandidates(db: Db, now: Date, reminderHorizon: Date): Promise<SubscriptionRow[]> {
  return db
    .select()
    .from(subscriptions)
    .where(
      or(
        and(
          inArray(subscriptions.state, ["active", "canceled_at_period_end"]),
          lte(subscriptions.currentPeriodEnd, now),
        ),
        and(eq(subscriptions.state, "past_due"), lte(subscriptions.graceUntil, now)),
        and(
          eq(subscriptions.state, "active"),
          gt(subscriptions.currentPeriodEnd, now),
          lte(subscriptions.currentPeriodEnd, reminderHorizon),
        ),
      ),
    );
}

export async function lockSubscriptionRow(
  tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
  id: string,
): Promise<SubscriptionRow | null> {
  const rows = await tx.select().from(subscriptions).where(eq(subscriptions.id, id)).for("update");
  return rows[0] ?? null;
}

type TxLike = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function updateSubscriptionState(
  tx: TxLike,
  id: string,
  v: { state: string; graceUntil: Date | null; now: Date },
): Promise<void> {
  await tx
    .update(subscriptions)
    .set({ state: v.state, graceUntil: v.graceUntil, updatedAt: v.now })
    .where(eq(subscriptions.id, id));
}

export async function eventExists(db: Db, id: string): Promise<boolean> {
  const rows = await db.select({ id: outbox.id }).from(outbox).where(eq(outbox.id, id)).limit(1);
  return rows.length > 0;
}

/** One invoice of the family with the payment it settles (provider and reference); null when absent. */
export async function getInvoiceWithPayment(
  db: Db,
  familyId: string,
  invoiceId: string,
): Promise<{ invoice: InvoiceRow; payment: PaymentRow | null } | null> {
  const [inv] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.familyId, familyId)))
    .limit(1);
  if (!inv) return null;
  const [payment] = await db.select().from(payments).where(eq(payments.id, inv.paymentId)).limit(1);
  return { invoice: inv, payment: payment ?? null };
}
