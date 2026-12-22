import { randomUUID } from "node:crypto";
import { FIXTURE_PHONES, makeUser, ok } from "@amar-poribar/fixtures";
import { expect, it } from "vitest";
import { withNudgeApp } from "../../../../tests/support/nudge-test.js";

it("moves forward, writes transition timestamps, and ignores a late delivery", () =>
  withNudgeApp(async ({ send, recipient, transition, sql }) => {
    const { nudgeId } = await send();
    expect(ok(await transition(recipient, nudgeId, "delivered"), "deliver")).toEqual({
      id: nudgeId,
      state: "delivered",
      reply: null,
    });
    const seen = ok(await transition(recipient, nudgeId, "seen"), "see");
    expect(seen).toEqual({ id: nudgeId, state: "seen", reply: null });
    expect(ok(await transition(recipient, nudgeId, "delivered"), "late delivery")).toEqual(seen);
    expect(ok(await transition(recipient, nudgeId, "reply", { reply: "coming" }), "reply")).toEqual({
      id: nudgeId,
      state: "replied",
      reply: "coming",
    });
    const [stored] = await sql`
      select state,
        (extract(epoch from delivered_at) * 1000)::double precision as delivered_at,
        (extract(epoch from seen_at) * 1000)::double precision as seen_at,
        (extract(epoch from replied_at) * 1000)::double precision as replied_at
      from comms.nudges where id = ${nudgeId}`;
    expect(stored).toEqual({
      state: "replied",
      delivered_at: expect.any(Number),
      seen_at: expect.any(Number),
      replied_at: expect.any(Number),
    });
  }));

it("sets seen directly when a device opens a buzz before sending a delivery acknowledgement", () =>
  withNudgeApp(async ({ send, recipient, transition }) => {
    const { nudgeId } = await send();
    const seen = ok(await transition(recipient, nudgeId, "seen"), "see");
    expect(seen).toEqual({ id: nudgeId, state: "seen", reply: null });
    expect(ok(await transition(recipient, nudgeId, "delivered"), "late delivery")).toEqual(seen);
  }));

it("notifies a connected sender by frame and skips the reply push", () =>
  withNudgeApp(async ({ connect, send, sender, recipient, transition, device, pushes }) => {
    await device(sender, "sender");
    const frames = await connect(sender);
    const { nudgeId } = await send();
    ok(await transition(recipient, nudgeId, "reply", { reply: "later" }), "reply");
    await expect
      .poll(() => frames.find((f) => f.t === "nudge.state"))
      .toMatchObject({
        t: "nudge.state",
        nudgeId,
        state: "replied",
        reply: "later",
      });
    expect(await pushes()).toEqual([]);
  }));

it("only pushes the reply to an offline sender", () =>
  withNudgeApp(async ({ send, sender, recipient, transition, device, pushes }) => {
    await device(sender, "sender");
    const { nudgeId } = await send();
    ok(await transition(recipient, nudgeId, "delivered"), "deliver");
    ok(await transition(recipient, nudgeId, "seen"), "see");
    expect(await pushes()).toEqual([]);
    ok(await transition(recipient, nudgeId, "reply", { reply: "coming" }), "reply");
    expect(await pushes()).toEqual([
      expect.objectContaining({
        token: "sender",
        data: expect.objectContaining({
          kind: "nudge",
          type: "nudge_reply",
          nudgeId,
          reply: "coming",
          body: "আসছি",
        }),
      }),
    ]);
  }));

it("accepts exactly one reply even when two devices reply concurrently", () =>
  withNudgeApp(async ({ send, recipient, transition, sql }) => {
    const { nudgeId } = await send();
    const [a, b] = await Promise.all([
      transition(recipient, nudgeId, "reply", { reply: "coming" }),
      transition(recipient, nudgeId, "reply", { reply: "later" }),
    ]);
    expect(ok(a, "first device").reply).toMatch(/^(coming|later)$/);
    expect(ok(b, "second device")).toEqual(a.body);
    expect(await sql`select 1 from platform.outbox where name = 'comms.NudgeStateChanged.v1'`).toHaveLength(1);
  }));

it("returns 404 to every other user and for unknown buzzes", () =>
  withNudgeApp(async ({ api, send, sender, recipient, transition }) => {
    const outsider = await makeUser(api, { phone: FIXTURE_PHONES.dadi });
    const { nudgeId } = await send();
    for (const who of [sender, outsider]) {
      for (const action of ["delivered", "seen", "reply"] as const) {
        const res = await transition(who, nudgeId, action, action === "reply" ? { reply: "coming" } : undefined);
        expect(res.status).toBe(404);
      }
    }
    expect((await transition(recipient, randomUUID(), "seen")).status).toBe(404);
    expect((await transition(recipient, nudgeId, "reply", { reply: "maybe" })).status).toBe(400);
  }));

it("returns startCall for the accepted call reply", () =>
  withNudgeApp(async ({ send, recipient, transition }) => {
    const { nudgeId } = await send();
    expect(ok(await transition(recipient, nudgeId, "reply", { reply: "call" }), "call reply")).toEqual({
      id: nudgeId,
      state: "replied",
      reply: "call",
      startCall: true,
    });
    expect(ok(await transition(recipient, nudgeId, "reply", { reply: "later" }), "duplicate reply")).toEqual({
      id: nudgeId,
      state: "replied",
      reply: "call",
    });
  }));

it("publishes one durable state event per actual change with the family id", () =>
  withNudgeApp(async ({ send, recipient, transition, sql }) => {
    const { nudgeId } = await send();
    ok(await transition(recipient, nudgeId, "delivered"), "deliver");
    ok(await transition(recipient, nudgeId, "seen"), "see");
    ok(await transition(recipient, nudgeId, "seen"), "see again");
    ok(await transition(recipient, nudgeId, "reply", { reply: "coming" }), "reply");
    const rows = await sql`select family_id, payload from platform.outbox
                          where name = 'comms.NudgeStateChanged.v1' order by id`;
    expect(rows).toEqual([
      { family_id: expect.any(String), payload: { nudgeId, state: "delivered" } },
      { family_id: expect.any(String), payload: { nudgeId, state: "seen" } },
      { family_id: expect.any(String), payload: { nudgeId, state: "replied", reply: "coming" } },
    ]);
  }));
