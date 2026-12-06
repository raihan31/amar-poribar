import { ok } from "@amar-poribar/fixtures";
import { expect, it } from "vitest";
import { withNudgeApp } from "../../../../tests/support/nudge-test.js";

it("AC-15: offline buzz goes sent → delivered → seen → replied", () =>
  withNudgeApp(async ({ connect, device, pushes, recipient, sender, send, transition }) => {
    await device(recipient, "recipient");
    const frames = await connect(sender);
    const { nudgeId, state } = await send();
    expect(state).toBe("sent");
    expect(await pushes()).toEqual([
      expect.objectContaining({
        token: "recipient",
        data: expect.objectContaining({ kind: "nudge", nudgeId }),
      }),
    ]);

    expect(ok(await transition(recipient, nudgeId, "delivered"), "deliver").state).toBe("delivered");
    expect(ok(await transition(recipient, nudgeId, "seen"), "see").state).toBe("seen");
    expect(ok(await transition(recipient, nudgeId, "reply", { reply: "coming" }), "reply")).toMatchObject({
      state: "replied",
      reply: "coming",
    });
    await expect
      .poll(() => frames.filter((f) => f.t === "nudge.state" && f.nudgeId === nudgeId).map((f) => f.state))
      .toEqual(["delivered", "seen", "replied"]);
  }));

it("AC-15: a connected recipient receives the buzz within two seconds and the sender sees delivery", () =>
  withNudgeApp(async ({ connect, recipient, sender, send, sql }) => {
    const senderFrames = await connect(sender);
    const recipientFrames = await connect(recipient);
    const started = performance.now();
    const { nudgeId, state } = await send();
    await expect
      .poll(() => recipientFrames.find((f) => f.t === "nudge" && f.nudgeId === nudgeId), { timeout: 2000 })
      .toBeDefined();
    expect(performance.now() - started).toBeLessThan(2000);
    expect(state).toBe("delivered");
    await expect
      .poll(() => senderFrames.find((f) => f.t === "nudge.state" && f.nudgeId === nudgeId))
      .toMatchObject({
        state: "delivered",
      });
    expect(await sql`select payload from platform.outbox where name = 'comms.NudgeStateChanged.v1'`).toEqual([
      { payload: { nudgeId, state: "delivered" } },
    ]);
  }));
