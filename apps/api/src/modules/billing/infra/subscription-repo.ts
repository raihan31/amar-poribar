import { desc, eq } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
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
