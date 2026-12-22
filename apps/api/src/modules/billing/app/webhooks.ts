import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { GatewayEvent, GatewayProvider, PaymentGateway } from "../infra/payment-gateway.js";
import {
  claimPaid,
  findPaymentByRef,
  forgetEvent,
  insertInvoice,
  linkPaymentSubscription,
  listReconcilable,
  lockSubscription,
  recordEvent,
  setPaymentStatus,
  upsertActiveSubscription,
  type PaymentRow,
} from "../infra/webhook-repo.js";
import { getPlanCatalogue } from "./catalogue.js";
import { activationPeriod } from "./activate-subscription.js";

export interface WebhookDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  logger: Pick<FastifyBaseLogger, "info" | "warn" | "error">;
  gatewayFor: (provider: GatewayProvider) => PaymentGateway;
  invalidate: (familyId: string) => void;
}

export interface WebhookResult {
  status: 200 | 400 | 401;
  body: Record<string, unknown>;
}

const PENDING_AFTER_MS = 5 * 60_000;
const GIVE_UP_AFTER_MS = 24 * 3600_000;

export function createWebhooks(deps: WebhookDeps) {
  /** One transaction: claim the payment, activate or extend the subscription, issue the invoice, publish the event. */
  async function settlePaid(payment: PaymentRow): Promise<boolean> {
    const now = deps.clock();
    const plan = (await getPlanCatalogue(deps.db)).find((p) => p.id === payment.planId);
    if (!plan) throw new Error(`payment ${payment.id} references unknown plan ${payment.planId}`);
    const interval = payment.interval === "year" ? "year" : "month";
    const settled = await deps.db.transaction(async (tx) => {
      if (!(await claimPaid(tx, payment.id, now))) return null;
      const existing = await lockSubscription(tx, payment.familyId);
      const live = existing && existing.state !== "expired" && existing.planId === payment.planId;
      const period = activationPeriod({ now, interval, currentPeriodEnd: live ? existing.currentPeriodEnd : null });
      const subId = await upsertActiveSubscription(tx, {
        familyId: payment.familyId,
        planId: payment.planId,
        interval,
        start: period.start,
        end: period.end,
        now,
      });
      await linkPaymentSubscription(tx, payment.id, subId);
      const year = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric" }).format(now);
      await insertInvoice(tx, { year, payment, start: period.start, end: period.end, now });
      await deps.bus.publish(
        tx,
        "billing.SubscriptionChanged.v1",
        {
          familyId: payment.familyId,
          planKey: plan.id,
          memberLimit: plan.limits.membersMax ?? Number.MAX_SAFE_INTEGER,
          aiQuotaMonth: plan.limits.aiEntriesMonth ?? Number.MAX_SAFE_INTEGER,
          historyMonths: plan.limits.historyMonths ?? 0,
          planId: plan.id,
          state: "active",
          periodEnd: period.end.toISOString(),
          reason: "payment",
        },
        { familyId: payment.familyId },
      );
      return true;
    });
    if (settled) deps.invalidate(payment.familyId);
    return settled === true;
  }

  /** Applies one verified event to its payment inside the caller's transaction scope (paid goes through settlePaid). */
  async function applyEvent(provider: GatewayProvider, event: GatewayEvent): Promise<void> {
    const payment = await findPaymentByRef(deps.db, provider, event.providerRef);
    if (!payment) {
      deps.logger.warn({ provider, eventId: event.eventId }, "webhook for unknown providerRef ignored");
      return;
    }
    if (payment.status === "paid") return;
    if (event.status === "paid" && event.amountPaisa !== payment.amountPaisa) {
      deps.logger.warn({ provider, paymentId: payment.id }, "amount_mismatch");
      await setPaymentStatus(deps.db, payment.id, "failed");
      return;
    }
    if (event.status === "paid") {
      await settlePaid(payment);
      return;
    }
    // failed / cancelled only move a payment that is still open
    if (payment.status === "created" || payment.status === "pending") {
      await setPaymentStatus(deps.db, payment.id, event.status === "failed" ? "failed" : "cancelled");
    }
  }

  return {
    /** FR-BILL-03: verified, idempotent. 200 for verified events, 401 bad signature, 400 malformed. */
    async handle(provider: GatewayProvider, headers: Record<string, string>, rawBody: Buffer): Promise<WebhookResult> {
      const verified = deps.gatewayFor(provider).verifyWebhook(headers, rawBody);
      if (!verified.ok) {
        deps.logger.warn({ provider, reason: verified.reason }, "webhook rejected");
        return verified.reason === "bad_body"
          ? { status: 400, body: { error: { code: "invalid_request", message: "Malformed webhook body" } } }
          : { status: 401, body: { error: { code: "invalid_signature", message: "Invalid signature" } } };
      }
      const event = verified.event;
      const hash = createHash("sha256").update(rawBody).digest("hex");
      // The dedupe row is written first; a crash while applying leaves it, so we remove it on failure to let the provider retry.
      const fresh = await recordEvent(deps.db, {
        provider,
        eventId: event.eventId,
        payloadHash: hash,
        receivedAt: deps.clock(),
      });
      if (!fresh) return { status: 200, body: { duplicate: true } };
      try {
        await applyEvent(provider, event);
      } catch (err) {
        await forgetEvent(deps.db, provider, event.eventId);
        throw err;
      }
      return { status: 200, body: { ok: true } };
    },

    /** `billing.reconcile-payments`: pending payments 5 min to 24 h old are checked with the provider (lost webhooks). */
    async reconcile(): Promise<{ checked: number; settled: number }> {
      const now = deps.clock();
      const rows = await listReconcilable(
        deps.db,
        new Date(now.getTime() - PENDING_AFTER_MS),
        new Date(now.getTime() - GIVE_UP_AFTER_MS),
      );
      let settled = 0;
      for (const p of rows) {
        try {
          const r = await deps.gatewayFor(p.provider as GatewayProvider).queryPayment(p.providerRef!);
          if (r.status !== "paid") continue;
          if (r.paidAmountPaisa !== undefined && r.paidAmountPaisa !== p.amountPaisa) {
            deps.logger.warn({ paymentId: p.id }, "amount_mismatch");
            await setPaymentStatus(deps.db, p.id, "failed");
            continue;
          }
          if (await settlePaid(p)) settled += 1;
        } catch (err) {
          deps.logger.error(
            { paymentId: p.id, err: err instanceof Error ? err.message : "unknown" },
            "reconcile failed",
          );
        }
      }
      return { checked: rows.length, settled };
    },
  };
}
export type Webhooks = ReturnType<typeof createWebhooks>;
