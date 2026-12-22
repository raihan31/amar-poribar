import { describe, expect, it } from "vitest";
import {
  activate,
  advance,
  cancel,
  renewReminderAt,
  renewReminderDue,
  step,
  type MachineSubscription,
} from "./subscription-machine.js";

const d = (s: string) => new Date(s);
const active = (now = d("2026-01-15T06:00:00Z")) => activate(now, "plus", "month");

describe("subscription machine", () => {
  it("month period: 31 Jan clamps to 28 Feb in Dhaka", () => {
    const a = activate(d("2026-01-31T06:00:00Z"), "plus", "month");
    expect(a.state).toBe("active");
    expect(a.currentPeriodEnd.toISOString()).toBe("2026-02-28T06:00:00.000Z");
  });

  it("month period keeps Dhaka day across the UTC date line", () => {
    // 31 Jan 20:00 UTC is 1 Feb 02:00 Dhaka; +1 month is 1 Mar 02:00 Dhaka
    const a = activate(d("2026-01-31T20:00:00Z"), "plus", "month");
    expect(a.currentPeriodEnd.toISOString()).toBe("2026-02-28T20:00:00.000Z");
  });

  it("year period is +12 months, 29 Feb clamps", () => {
    expect(activate(d("2024-02-29T06:00:00Z"), "plus", "year").currentPeriodEnd.toISOString()).toBe(
      "2025-02-28T06:00:00.000Z",
    );
    expect(activate(d("2026-03-10T06:00:00Z"), "plus", "year").currentPeriodEnd.toISOString()).toBe(
      "2027-03-10T06:00:00.000Z",
    );
  });

  it("renewal reminder is 3 days before period end", () => {
    const a = active();
    expect(renewReminderAt(a).toISOString()).toBe("2026-02-12T06:00:00.000Z");
    expect(renewReminderDue(a, d("2026-02-12T05:59:59Z"))).toBe(false);
    expect(renewReminderDue(a, d("2026-02-12T06:00:00Z"))).toBe(true);
    expect(renewReminderDue(a, d("2026-02-15T06:00:00Z"))).toBe(false);
  });

  it("active stays until period end, then past_due with 3 day grace", () => {
    const a = active();
    expect(step(a, d("2026-02-15T05:59:59Z"))).toBeNull();
    const s = step(a, d("2026-02-15T06:00:00Z"))!;
    expect(s.reason).toBe("past_due");
    expect(s.next.state).toBe("past_due");
    expect(s.next.graceUntil!.toISOString()).toBe("2026-02-18T06:00:00.000Z");
  });

  it("grace boundary: expired exactly at grace_until", () => {
    const pd = step(active(), d("2026-02-15T06:00:00Z"))!.next;
    expect(step(pd, d("2026-02-18T05:59:59Z"))).toBeNull();
    const e = step(pd, d("2026-02-18T06:00:00Z"))!;
    expect(e.reason).toBe("expired");
    expect(e.next.state).toBe("expired");
    expect(step(e.next, d("2030-01-01T00:00:00Z"))).toBeNull();
  });

  it("cancel then expiry at period end with no grace", () => {
    const c = cancel(active(), d("2026-01-20T00:00:00Z"));
    expect(c.state).toBe("canceled_at_period_end");
    expect(c.canceledAt).toEqual(d("2026-01-20T00:00:00Z"));
    expect(step(c, d("2026-02-15T05:59:59Z"))).toBeNull();
    const e = step(c, d("2026-02-15T06:00:00Z"))!;
    expect(e.reason).toBe("canceled");
    expect(e.next.state).toBe("expired");
    expect(e.next.graceUntil).toBeNull();
  });

  it("cancel is idempotent and does nothing when expired", () => {
    const c = cancel(active(), d("2026-01-20T00:00:00Z"));
    expect(cancel(c, d("2026-01-21T00:00:00Z"))).toBe(c);
    const exp: MachineSubscription = { ...active(), state: "expired" };
    expect(cancel(exp, d("2026-03-01T00:00:00Z"))).toBe(exp);
  });

  it("a late sweep crosses both boundaries in order", () => {
    const r = advance(active(), d("2026-03-01T00:00:00Z"));
    expect(r.changes.map((c) => c.reason)).toEqual(["past_due", "expired"]);
    expect(r.final.state).toBe("expired");
  });

  it("renewal extends from the later of now and current period end", () => {
    const a = active(); // ends 15 Feb 06:00Z
    const early = activate(d("2026-02-01T00:00:00Z"), "plus", "month", a);
    expect(early.currentPeriodStart).toEqual(a.currentPeriodEnd);
    expect(early.currentPeriodEnd.toISOString()).toBe("2026-03-15T06:00:00.000Z");
    const pd = step(a, d("2026-02-16T00:00:00Z"))!.next;
    const late = activate(d("2026-02-16T00:00:00Z"), "plus", "month", pd);
    expect(late.currentPeriodStart).toEqual(d("2026-02-16T00:00:00Z"));
    expect(late.state).toBe("active");
    expect(late.graceUntil).toBeNull();
  });

  it("renewal after expiry starts fresh from now", () => {
    const exp: MachineSubscription = { ...active(), state: "expired" };
    const r = activate(d("2026-02-10T00:00:00Z"), "plus", "month", exp);
    expect(r.currentPeriodStart).toEqual(d("2026-02-10T00:00:00Z"));
  });
});
