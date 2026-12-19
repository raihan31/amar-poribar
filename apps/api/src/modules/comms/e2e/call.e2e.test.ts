import { randomUUID } from "node:crypto";
import {
  FIXTURE_PHONES,
  injectClient,
  inviteAndJoin,
  makeFamily,
  makeUser,
  type FixtureUser,
} from "@amar-poribar/fixtures";
import { expect, it } from "vitest";
import WebSocket from "ws";
import { buildTestApp } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";

type Frame = { t: string; id?: string } & Record<string, unknown>;

/** AC-32 (signalling part): two real clients through the real hub complete a call. */
it("AC-32: invite, accept, offer/answer/ice, end through the real hub", () =>
  withTestDb(async ({ db, sql }) => {
    const testApp = await buildTestApp({ db, sql });
    const sockets: WebSocket[] = [];
    try {
      const fixtures = injectClient(testApp.app);
      const caller = await makeUser(fixtures, { phone: FIXTURE_PHONES.abbu });
      const callee = await makeUser(fixtures, { phone: FIXTURE_PHONES.ammu });
      const family = await makeFamily(fixtures, caller, { name: "রহিম পরিবার" });
      await inviteAndJoin(fixtures, caller, callee, "member", family.id);
      const address = await testApp.app.listen({ port: 0, host: "127.0.0.1" });

      async function connect(user: FixtureUser) {
        const socket = new WebSocket(`${address.replace("http:", "ws:")}/v1/ws`);
        sockets.push(socket);
        const frames: Frame[] = [];
        socket.on("message", (d) => frames.push(JSON.parse((d as Buffer).toString()) as Frame));
        await new Promise<void>((resolve, reject) => {
          socket.once("open", resolve);
          socket.once("error", reject);
        });
        const send = (o: Record<string, unknown>) => {
          const id = randomUUID();
          socket.send(JSON.stringify({ ts: new Date().toISOString(), ...o, id }));
          return id;
        };
        const reply = async (id: string) => {
          await expect.poll(() => frames.find((f) => f.id === id && (f.t === "ack" || f.t === "err"))).toBeDefined();
          return frames.find((f) => f.id === id)!;
        };
        expect(
          (await reply(send({ t: "auth", token: user.accessToken, deviceId: randomUUID(), familyId: family.id }))).t,
        ).toBe("ack");
        return { frames, call: async (o: Record<string, unknown>) => reply(send(o)) };
      }

      const a = await connect(caller);
      const b = await connect(callee);
      const callId = randomUUID();
      expect((await a.call({ t: "call.invite", callId, familyId: family.id, to: [callee.userId] })).t).toBe("ack");
      await expect
        .poll(() => b.frames.find((f) => f.t === "call.invite"))
        .toMatchObject({ callId, from: caller.userId });
      expect((await b.call({ t: "call.accept", callId })).t).toBe("ack");
      await expect.poll(() => a.frames.find((f) => f.t === "call.accepted")).toMatchObject({ by: callee.userId });
      expect((await a.call({ t: "call.offer", callId, to: callee.userId, sdp: "offer" })).t).toBe("ack");
      await expect.poll(() => b.frames.find((f) => f.t === "call.offer")).toMatchObject({ sdp: "offer" });
      expect((await b.call({ t: "call.answer", callId, to: caller.userId, sdp: "answer" })).t).toBe("ack");
      await expect.poll(() => a.frames.find((f) => f.t === "call.answer")).toMatchObject({ sdp: "answer" });
      expect((await a.call({ t: "call.ice", callId, to: callee.userId, candidate: { c: 1 } })).t).toBe("ack");
      await expect.poll(() => b.frames.find((f) => f.t === "call.ice")).toMatchObject({ candidate: { c: 1 } });
      expect((await a.call({ t: "call.end", callId })).t).toBe("ack");
      await expect.poll(() => b.frames.find((f) => f.t === "call.end")).toMatchObject({ by: caller.userId });

      expect(await sql`select outcome from comms.call_sessions where id = ${callId}`).toEqual([
        { outcome: "completed" },
      ]);
      expect(await sql`select payload from platform.outbox where name = 'comms.CallEnded.v1'`).toEqual([
        { payload: expect.objectContaining({ callId, outcome: "completed" }) },
      ]);
    } finally {
      for (const s of sockets) s.terminate();
      await testApp.close();
    }
  }));
