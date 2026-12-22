import { createHash } from "node:crypto";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import {
  advance,
  renewReminderDue,
  RENEW_REMINDER_DAYS,
  type MachineSubscription,
} from "../domain/subscription-machine.js";
import {
  eventExists,
  listSweepCandidates,
  lockSubscriptionRow,
  updateSubscriptionState,
  type SubscriptionRow,
} from "../infra/subscription-repo.js";
import { getPlanCatalogue } from "./catalogue.js";

export interface SubscriptionSweepDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  invalidate: (familyId: string) => void;
  logger?: { warn: (obj: object, msg: string) => void };
}

const toMachine = (r: SubscriptionRow): MachineSubscription => ({
  planId: r.planId,
  interval: r.interval === "year" ? "year" : "month",
  state: r.state as MachineSubscription["state"],
  currentPeriodStart: r.currentPeriodStart ?? r.createdAt,
  currentPeriodEnd: r.currentPeriodEnd ?? r.createdAt,
  graceUntil: r.graceUntil,
  canceledAt: r.canceledAt,
});

/**
 * `billing.subscription-sweep` (hourly): applies due transitions (active -> past_due -> expired, canceled -> expired),
 * publishes `SubscriptionChanged` per transition, and sends the renewal reminder 3 days before period end.
 * Idempotent: each row is locked and re-evaluated, reminders are deduplicated per period.
 */
export function createSubscriptionSweep(deps: SubscriptionSweepDeps) {
  async function transition(id: string, now: Date): Promise<string | null> {
    const plans = await getPlanCatalogue(deps.db);
    const free = plans.find((p) => p.id === "free");
    return deps.db.transaction(async (tx) => {
      const row = await lockSubscriptionRow(tx, id);
      if (!row) return null;
      const { final, changes } = advance(toMachine(row), now);
      if (changes.length === 0) return null;
      await updateSubscriptionState(tx, id, { state: final.state, graceUntil: final.graceUntil, now });
      for (const c of changes) {
        // While past_due the paid plan still applies; once expired the family is on Free (entitlements fall back).
        const plan = c.sub.state === "expired" ? free : plans.find((p) => p.id === c.sub.planId);
        const limits = plan?.limits;
        await deps.bus.publish(
          tx,
          "billing.SubscriptionChanged.v1",
          {
            familyId: row.familyId,
            planKey: plan?.id ?? c.sub.planId,
            memberLimit: limits?.membersMax ?? Number.MAX_SAFE_INTEGER,
            aiQuotaMonth: limits?.aiEntriesMonth ?? Number.MAX_SAFE_INTEGER,
            historyMonths: limits?.historyMonths ?? 0,
            planId: plan?.id ?? c.sub.planId,
            state: c.sub.state,
            periodEnd: c.sub.currentPeriodEnd.toISOString(),
            reason: c.reason,
          },
          { familyId: row.familyId },
        );
      }
      return row.familyId;
    });
  }

  /** Deterministic event id per (subscription, period end): a repeat sweep finds it and sends nothing. */
  function reminderEventId(row: SubscriptionRow): string {
    const h = createHash("sha256").update(`renewal:${row.id}:${row.currentPeriodEnd?.toISOString()}`).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }

  /** Publishes `billing.RenewalDue.v1`; the notifications module turns it into a `plan_changed` item (reason renewal). */
  async function remind(row: SubscriptionRow): Promise<boolean> {
    const id = reminderEventId(row);
    if (await eventExists(deps.db, id)) return false;
    await deps.db.transaction((tx) =>
      deps.bus.publish(
        tx,
        "billing.RenewalDue.v1",
        {
          familyId: row.familyId,
          planKey: row.planId,
          periodEnd: row.currentPeriodEnd!.toISOString(),
          reason: "renewal",
        },
        { id, familyId: row.familyId },
      ),
    );
    return true;
  }

  return {
    async run(): Promise<{ transitioned: number; reminded: number }> {
      const now = deps.clock();
      const horizon = new Date(now.getTime() + RENEW_REMINDER_DAYS * 86_400_000);
      const candidates = await listSweepCandidates(deps.db, now, horizon);
      let transitioned = 0;
      let reminded = 0;
      for (const row of candidates) {
        const m = toMachine(row);
        if (renewReminderDue(m, now)) {
          try {
            if (await remind(row)) reminded++;
          } catch (err) {
            deps.logger?.warn({ err, subscriptionId: row.id }, "renewal reminder failed");
          }
          continue;
        }
        const familyId = await transition(row.id, now);
        if (familyId) {
          deps.invalidate(familyId);
          transitioned++;
        }
      }
      return { transitioned, reminded };
    },
  };
}

export type SubscriptionSweep = ReturnType<typeof createSubscriptionSweep>;
