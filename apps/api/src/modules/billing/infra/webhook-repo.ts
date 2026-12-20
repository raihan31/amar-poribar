import { and, eq, gt, isNotNull, lt, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { invoices, payments, subscriptions, webhookEvents } from "../schema.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type PaymentRow = typeof payments.$inferSelect;
export type SubscriptionRow = typeof subscriptions.$inferSelect;

/** True when the event was new; false when (provider, eventId) was already stored. */
export async function recordEvent(
  db: Db,
  e: { provider: string; eventId: string; payloadHash: string; receivedAt: Date },
): Promise<boolean> {
  const rows = await db.insert(webhookEvents).values(e).onConflictDoNothing().returning({ id: webhookEvents.eventId });
  return rows.length > 0;
}

export async function forgetEvent(db: Db, provider: string, eventId: string): Promise<void> {
  await db.delete(webhookEvents).where(and(eq(webhookEvents.provider, provider), eq(webhookEvents.eventId, eventId)));
}

export async function findPaymentByRef(db: Db, provider: string, providerRef: string): Promise<PaymentRow | null> {
  const rows = await db
    .select()
    .from(payments)
    .where(and(eq(payments.provider, provider), eq(payments.providerRef, providerRef)))
    .limit(1);
  return rows[0] ?? null;
}

export async function setPaymentStatus(db: Db, id: string, status: "failed" | "cancelled"): Promise<void> {
  await db.update(payments).set({ status }).where(eq(payments.id, id));
}

export async function listReconcilable(db: Db, olderThan: Date, newerThan: Date): Promise<PaymentRow[]> {
  return db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.status, "pending"),
        isNotNull(payments.providerRef),
        lt(payments.createdAt, olderThan),
        gt(payments.createdAt, newerThan),
      ),
    );
}

/** Marks the payment paid; false when it already was (another delivery won the race). */
export async function claimPaid(tx: Tx, id: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(payments)
    .set({ status: "paid", paidAt: now })
    .where(and(eq(payments.id, id), sql`${payments.status} <> 'paid'`))
    .returning({ id: payments.id });
  return rows.length > 0;
}

export async function lockSubscription(tx: Tx, familyId: string): Promise<SubscriptionRow | null> {
  const rows = await tx.select().from(subscriptions).where(eq(subscriptions.familyId, familyId)).for("update");
  return rows[0] ?? null;
}

export async function upsertActiveSubscription(
  tx: Tx,
  v: { familyId: string; planId: string; interval: string; start: Date; end: Date; now: Date },
): Promise<string> {
  const values = {
    planId: v.planId,
    interval: v.interval,
    state: "active",
    currentPeriodStart: v.start,
    currentPeriodEnd: v.end,
    graceUntil: null,
    canceledAt: null,
    updatedAt: v.now,
  };
  const [row] = await tx
    .insert(subscriptions)
    .values({ familyId: v.familyId, ...values, createdAt: v.now })
    .onConflictDoUpdate({ target: subscriptions.familyId, set: values })
    .returning({ id: subscriptions.id });
  return row!.id;
}

export async function linkPaymentSubscription(tx: Tx, paymentId: string, subscriptionId: string): Promise<void> {
  await tx.update(payments).set({ subscriptionId }).where(eq(payments.id, paymentId));
}

/** `APB-{yyyy}-{seq 6 digits}` from `billing.invoice_seq`. */
export async function insertInvoice(
  tx: Tx,
  v: { year: string; payment: PaymentRow; start: Date; end: Date; now: Date },
): Promise<void> {
  const seq = (await tx.execute(sql`select nextval('billing.invoice_seq')::text as n`)) as unknown as { n: string }[];
  await tx.insert(invoices).values({
    number: `APB-${v.year}-${seq[0]!.n.padStart(6, "0")}`,
    familyId: v.payment.familyId,
    paymentId: v.payment.id,
    planId: v.payment.planId,
    periodStart: v.start,
    periodEnd: v.end,
    amountPaisa: v.payment.amountPaisa,
    status: "paid",
    issuedAt: v.now,
  });
}
