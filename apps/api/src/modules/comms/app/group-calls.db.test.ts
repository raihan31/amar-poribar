import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { PgFanout } from "../../../platform/realtime/fanout.js";
import { Hub } from "../../../platform/realtime/hub.js";
import { realtimePlugin } from "../../../platform/realtime/plugin.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { createAuthz } from "./authz.js";
import { bindCallFrames, type CallsService } from "./calls.js";
import { registerWsHandlers } from "./ws-handlers.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const U = [1, 2, 3, 4, 5].map(
  (n) =>
    `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`,
);
const [A, B, C, D, E] = U as [string, string, string, string, string];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class Client {
  readonly frames: Frame[] = [];
  constructor(readonly ws: WebSocket) {
    ws.on("message", (d) => this.frames.push(JSON.parse((d as Buffer).toString("utf8")) as Frame));
  }
  async call(o: Record<string, unknown>): Promise<Frame> {
    const id = randomUUID();
    this.ws.send(JSON.stringify({ ts: new Date().toISOString(), ...o, id }));
    return this.waitFor((f) => (f.t === "ack" || f.t === "err") && f.id === id, "reply");
  }
  async waitFor(pred: (f: Frame) => boolean, what: string): Promise<Frame> {
    const start = Date.now();
    for (;;) {
      const f = this.frames.find(pred);
      if (f) return f;
      if (Date.now() - start > 3000) throw new Error(`timed out waiting for ${what}`);
      await sleep(10);
    }
  }
  count(t: string): number {
    return this.frames.filter((f) => f.t === t).length;
  }
}

let t: OwnedTestDb;
let app: FastifyInstance;
let port: number;
let calls: CallsService;
let groupCalls = true;
const members = new Set<string>();
const clients: Client[] = [];

beforeAll(async () => {
  t = await createTestDb();
  const families = { isMember: async (familyId: string, userId: string) => members.has(`${familyId}:${userId}`) };
  const hub = new Hub({
    verifyAccessToken: (token) => ({ userId: token.slice(4) }),
    isMember: (userId, familyId) => families.isMember(familyId, userId),
    fanout: new PgFanout(t.sql),
  });
  const authz = createAuthz({ db: t.db, families });
  const router = registerWsHandlers({ db: t.db, hub, authz });
  calls = bindCallFrames(router, {
    db: t.db,
    bus: new EventBus(),
    clock: () => new Date(),
    hub,
    authz,
    groupCallsEnabled: async () => groupCalls,
  });
  app = Fastify();
  await app.register(realtimePlugin, { hub });
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as { port: number }).port;
});

afterAll(async () => {
  calls.stop();
  await app.close();
  await t.drop();
});

beforeEach(async () => {
  await t.truncateAll();
  members.clear();
  groupCalls = true;
  for (const u of U) members.add(`${FAMILY}:${u}`);
});

afterEach(() => {
  for (const c of clients.splice(0)) c.ws.terminate();
});

async function connect(userId: string): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`);
  const c = new Client(ws);
  clients.push(c);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  expect((await c.call({ t: "auth", token: `tok:${userId}`, deviceId: `d-${userId}`, familyId: FAMILY })).t).toBe(
    "ack",
  );
  return c;
}

const invite = (c: Client, callId: string, to: string[]) => c.call({ t: "call.invite", callId, familyId: FAMILY, to });
async function states(callId: string) {
  const rows = await t.sql<{ user_id: string; state: string }[]>`
    select user_id, state from comms.call_participants where call_id = ${callId}`;
  return Object.fromEntries(rows.map((r) => [r.user_id, r.state]));
}
async function outcome(callId: string) {
  const [row] = await t.sql<{ outcome: string | null }[]>`select outcome from comms.call_sessions where id = ${callId}`;
  return row?.outcome;
}

describe("group calls", () => {
  it("fifth participant rejected", async () => {
    const a = await connect(A);
    const ok = randomUUID();
    expect((await invite(a, ok, [B, C, D])).t).toBe("ack");
    expect(await states(ok)).toEqual({ [A]: "joined", [B]: "ringing", [C]: "ringing", [D]: "ringing" });
    const too = randomUUID();
    expect(await invite(a, too, [B, C, D, E])).toMatchObject({ t: "err", code: "invalid" });
    expect(await states(too)).toEqual({});
  });

  it("late join announces participant", async () => {
    const [a, b, c] = [await connect(A), await connect(B), await connect(C)];
    const callId = randomUUID();
    await invite(a, callId, [B, C]);
    expect((await b.call({ t: "call.accept", callId })).t).toBe("ack");
    await a.waitFor((f) => f.t === "call.participant" && f.userId === B, "A told about B");
    expect((await c.call({ t: "call.join", callId })).t).toBe("ack");
    for (const who of [a, b]) {
      expect(await who.waitFor((f) => f.t === "call.participant" && f.userId === C, "C joined")).toMatchObject({
        callId,
        state: "joined",
      });
    }
    expect(c.count("call.participant")).toBe(0);
    expect(await states(callId)).toEqual({ [A]: "joined", [B]: "joined", [C]: "joined" });
  });

  it("join is refused for strangers and finished calls", async () => {
    const [a, b, d] = [await connect(A), await connect(B), await connect(D)];
    const callId = randomUUID();
    await invite(a, callId, [B]);
    expect(await d.call({ t: "call.join", callId })).toMatchObject({ t: "err", code: "forbidden" });
    await b.call({ t: "call.reject", callId });
    expect(await b.call({ t: "call.join", callId })).toMatchObject({ t: "err", code: "not_found" });
  });

  it("relay only to named participant", async () => {
    const [a, b, c, d] = [await connect(A), await connect(B), await connect(C), await connect(D)];
    const callId = randomUUID();
    await invite(a, callId, [B, C]);
    await b.call({ t: "call.accept", callId });
    await c.call({ t: "call.accept", callId });
    expect((await b.call({ t: "call.offer", callId, to: C, sdp: "sdp-b" })).t).toBe("ack");
    await c.waitFor((f) => f.t === "call.offer" && f.from === B, "offer at C");
    await sleep(100);
    expect(a.count("call.offer")).toBe(0);
    expect(d.count("call.offer")).toBe(0);
    expect(await b.call({ t: "call.offer", callId, to: D, sdp: "x" })).toMatchObject({ t: "err", code: "forbidden" });
    expect(await d.call({ t: "call.offer", callId, to: A, sdp: "x" })).toMatchObject({ t: "err", code: "forbidden" });
  });

  it("flag off rejects more than one recipient", async () => {
    groupCalls = false;
    const a = await connect(A);
    expect(await invite(a, randomUUID(), [B, C])).toMatchObject({ t: "err", code: "forbidden" });
    expect((await invite(a, randomUUID(), [B])).t).toBe("ack");
  });

  it("four clients join and leave with correct states and outcome", async () => {
    const [a, b, c, d] = [await connect(A), await connect(B), await connect(C), await connect(D)];
    const callId = randomUUID();
    await invite(a, callId, [B, C, D]);
    await b.call({ t: "call.accept", callId });
    await c.call({ t: "call.join", callId });
    await d.call({ t: "call.reject", callId });
    expect(await states(callId)).toEqual({ [A]: "joined", [B]: "joined", [C]: "joined", [D]: "declined" });
    await a.call({ t: "call.end", callId });
    expect(await outcome(callId)).toBeNull();
    await b.call({ t: "call.end", callId });
    expect(await outcome(callId)).toBe("completed");
    expect(await states(callId)).toEqual({ [A]: "left", [B]: "left", [C]: "left", [D]: "declined" });
  });

  it("nobody joined: initiator hangup cancels, ringers are cancelled", async () => {
    const [a, b, c] = [await connect(A), await connect(B), await connect(C)];
    const callId = randomUUID();
    await invite(a, callId, [B, C]);
    await a.call({ t: "call.end", callId });
    expect(await outcome(callId)).toBe("cancelled");
    expect(b.count("call.cancel") + c.count("call.cancel")).toBeGreaterThan(0);
  });
});
