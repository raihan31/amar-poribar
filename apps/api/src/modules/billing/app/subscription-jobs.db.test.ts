import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { HttpError } from "../../../platform/errors.js";
import { activate } from "../domain/subscription-machine.js";
import { getSubscription } from "../infra/subscription-repo.js";
import { upsertActiveSubscription } from "../infra/webhook-repo.js";
import { subscriptions } from "../schema.js";
import { snapshotOf } from "./checkout.js";
import { createEntitlements } from "./entitlements.js";
import { createSubscriptionSweep } from "./subscription-jobs.js";

const T0 = new Date("2026-01-15T06:00:00.000Z");
const at = (iso: string) => new Date(iso);

async function setup(t: Parameters<Parameters<typeof withTestDb>[0]>[0]) {
  const { db } = t;
  let now = T0;
  const bus = new EventBus();
  const events: { reason?: string; state?: string; planKey: string }[] = [];
  bus.onInTx("billing.SubscriptionChanged.v1", (e) => {
    events.push(e.payload);
  });
  const notes: { id: string; payload: { reason: string; periodEnd: string } }[] = [];
  bus.onInTx("billing.RenewalDue.v1", (e) => {
    notes.push({ id: e.id, payload: e.payload });
  });
  const ent = createEntitlements({
    db,
    clock: () => now,
    subscriptionOf: async (f) => snapshotOf(await getSubscription(db, f)),
  });
  const sweep = createSubscriptionSweep({
    db,
    bus,
    clock: () => now,
    invalidate: (f) => ent.invalidate(f),
  });
  const family = randomUUID();
  async function pay(planId: string, interval: "month" | "year" = "month") {
    const cur = await getSubscription(db, family);
    const a = activate(
      now,
      planId,
      interval,
      cur && cur.currentPeriodEnd
        ? { ...cur, currentPeriodEnd: cur.currentPeriodEnd, state: cur.state as "active" }
        : null,
    );
    await db.transaction((tx) =>
      upsertActiveSubscription(tx, {
        familyId: family,
        planId,
        interval,
        start: a.currentPeriodStart,
        end: a.currentPeriodEnd,
        now,
      }),
    );
    ent.invalidate(family);
  }
  return { db, ent, sweep, events, notes, family, pay, setNow: (d: Date) => (now = d) };
}

describe("subscription sweep (db)", () => {
  it("active -> past_due -> expired", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      await s.sweep.run();
      expect((await getSubscription(s.db, s.family))!.state).toBe("active");

      s.setNow(at("2026-02-15T06:00:00Z"));
      await s.sweep.run();
      const pd = (await getSubscription(s.db, s.family))!;
      expect(pd.state).toBe("past_due");
      expect(pd.graceUntil!.toISOString()).toBe("2026-02-18T06:00:00.000Z");
      expect((await s.ent.entitlements(s.family)).planId).toBe("plus"); // still paid during grace

      s.setNow(at("2026-02-18T06:00:00Z"));
      await s.sweep.run();
      expect((await getSubscription(s.db, s.family))!.state).toBe("expired");
      expect(s.events.map((e) => e.reason)).toEqual(["past_due", "expired"]);
      expect(s.events[1]).toMatchObject({ state: "expired", planKey: "free" });

      await s.sweep.run(); // idempotent
      expect(s.events).toHaveLength(2);
    });
  });

  it("canceled expires at period end with reason canceled", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      await s.db
        .update(subscriptions)
        .set({ state: "canceled_at_period_end", canceledAt: T0 })
        .where(eq(subscriptions.familyId, s.family));
      s.setNow(at("2026-02-14T00:00:00Z"));
      await s.sweep.run();
      expect((await getSubscription(s.db, s.family))!.state).toBe("canceled_at_period_end");
      s.setNow(at("2026-02-15T06:00:00Z"));
      await s.sweep.run();
      expect((await getSubscription(s.db, s.family))!.state).toBe("expired");
      expect(s.events.map((e) => e.reason)).toEqual(["canceled"]);
    });
  });

  it("renewal reminder 3 days before, once per period", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      s.setNow(at("2026-02-12T05:00:00Z"));
      await s.sweep.run();
      expect(s.notes).toHaveLength(0);
      s.setNow(at("2026-02-12T06:00:00Z"));
      await s.sweep.run();
      expect(s.notes).toHaveLength(1);
      expect(s.notes[0]!.payload).toMatchObject({ reason: "renewal", periodEnd: "2026-02-15T06:00:00.000Z" });
      s.setNow(at("2026-02-12T07:00:00Z"));
      await s.sweep.run();
      expect(s.notes).toHaveLength(1);
    });
  });

  it("entitlements fall back to free", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      const paid = await s.ent.entitlements(s.family);
      expect(paid.features.ask).toBe(true);
      expect(paid.membersMax).toBeGreaterThan(3);
      s.setNow(at("2026-02-18T06:00:00Z"));
      await s.sweep.run();
      const e = await s.ent.entitlements(s.family);
      expect(e).toMatchObject({ planId: "free", state: "expired", membersMax: 3, aiEntriesMonth: 100 });
      await expect(s.ent.assertFeature(s.family, "ask")).rejects.toMatchObject({ status: 402, code: "plan_required" });
      await expect(s.ent.assertFeature(s.family, "receiptVision")).rejects.toBeInstanceOf(HttpError);
    });
  });

  it("history limit contract: historyMonths is 6 on Free/expired and null while on an unlimited plan", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      expect((await s.ent.entitlements(s.family)).historyMonths).toBe(6);
      await s.pay("plus");
      const plus = await s.ent.entitlements(s.family);
      expect(plus.historyMonths).toBeNull(); // null = no filter; reporting and ledger filter only when not null
      s.setNow(at("2026-02-18T06:00:00Z"));
      await s.sweep.run();
      expect((await s.ent.entitlements(s.family)).historyMonths).toBe(6);
    });
  });

  it("extra members remain, only inviting is blocked", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      await s.ent.assertMemberCapacity(s.family, 5); // 6th member fine on plus
      s.setNow(at("2026-02-18T06:00:00Z"));
      await s.sweep.run();
      await expect(s.ent.assertMemberCapacity(s.family, 5)).rejects.toMatchObject({
        status: 409,
        code: "plan_member_limit",
      });
      await expect(s.ent.assertMemberCapacity(s.family, 3)).rejects.toMatchObject({ code: "plan_member_limit" });
      await s.ent.assertMemberCapacity(s.family, 2); // under the Free limit of 3 still allowed
    });
  });

  it("upgrade restores features", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus");
      s.setNow(at("2026-02-20T00:00:00Z"));
      await s.sweep.run();
      expect((await s.ent.entitlements(s.family)).planId).toBe("free");
      await s.pay("plus");
      const e = await s.ent.entitlements(s.family);
      expect(e).toMatchObject({ planId: "plus", state: "active" });
      expect(e.features.ask).toBe(true);
      await s.ent.assertFeature(s.family, "ask");
    });
  });

  it("renewal while past_due extends from now, while active from period end", async () => {
    await withTestDb(async (t) => {
      const s = await setup(t);
      await s.pay("plus"); // ends 15 Feb 06:00
      s.setNow(at("2026-02-01T00:00:00Z"));
      await s.pay("plus");
      expect((await getSubscription(s.db, s.family))!.currentPeriodEnd!.toISOString()).toBe("2026-03-15T06:00:00.000Z");
      s.setNow(at("2026-03-16T00:00:00Z"));
      await s.sweep.run();
      expect((await getSubscription(s.db, s.family))!.state).toBe("past_due");
      await s.pay("plus");
      const row = (await getSubscription(s.db, s.family))!;
      expect(row.state).toBe("active");
      expect(row.currentPeriodEnd!.toISOString()).toBe("2026-04-16T00:00:00.000Z");
      expect(row.graceUntil).toBeNull();
    });
  });
});
