import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { PgFanout } from "../../../platform/realtime/fanout.js";
import { Hub } from "../../../platform/realtime/hub.js";
import { realtimePlugin } from "../../../platform/realtime/plugin.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { createAuthz } from "./authz.js";
import { bindCallFrames, CALL_DISCONNECT_GRACE_MS, type CallsService } from "./calls.js";
import { registerWsHandlers } from "./ws-handlers.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OUTSIDER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const SECRET_SDP = "v=0 SECRET-SDP-MARKER a=candidate:1 1 udp 1 10.0.0.1 9 typ host";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tick = () => new Promise<void>((r) => setImmediate(r));

class Client {
  readonly frames: Frame[] = [];
  constructor(readonly ws: WebSocket) {
    ws.on("message", (d) => this.frames.push(JSON.parse((d as Buffer).toString("utf8")) as Frame));
  }
  send(o: Record<string, unknown>): string {
    const id = randomUUID();
    this.ws.send(JSON.stringify({ ts: new Date().toISOString(), ...o, id }));
    return id;
  }
  async waitFor(pred: (f: Frame) => boolean, what: string, timeoutMs = 3000): Promise<Frame> {
    const start = Date.now();
    for (;;) {
      const f = this.frames.find(pred);
      if (f) return f;
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
      await tick();
      await sleep(10);
    }
  }
  reply(id: string): Promise<Frame> {
    return this.waitFor((f) => (f.t === "ack" || f.t === "err") && f.id === id, `reply to ${id}`);
  }
  /** Sends a frame and returns its ack/err. */
  async call(o: Record<string, unknown>): Promise<Frame> {
    return this.reply(this.send(o));
  }
  has(t: string, callId: string): boolean {
    return this.frames.some((f) => f.t === t && f.callId === callId);
  }
}

let t: OwnedTestDb;
let app: FastifyInstance;
let port: number;
let hub: Hub;
let calls: CallsService;
let groupCalls = false;
const logged: unknown[][] = [];
const members = new Set<string>();
const suspended = new Set<string>();
const clients: Client[] = [];

beforeAll(async () => {
  t = await createTestDb();
  const families = { isMember: async (familyId: string, userId: string) => members.has(`${familyId}:${userId}`) };
  hub = new Hub({
    verifyAccessToken: (token) => ({ userId: token.slice(4) }),
    isMember: (userId, familyId) => families.isMember(familyId, userId),
    fanout: new PgFanout(t.sql),
  });
  const authz = createAuthz({ db: t.db, families });
  const router = registerWsHandlers({
    db: t.db,
    hub,
    authz,
    assertFamilyWritable: async (familyId) => {
      if (suspended.has(familyId)) {
        const { HttpError } = await import("../../../platform/errors.js");
        throw new HttpError(403, "family_suspended", "suspended");
      }
    },
  });
  const spy = (...args: unknown[]) => void logged.push(args);
  calls = bindCallFrames(router, {
    db: t.db,
    bus: new EventBus(),
    clock: () => new Date(),
    hub,
    authz,
    groupCallsEnabled: async () => groupCalls,
    logger: { debug: spy },
    onError: (...args) => spy(...args),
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
  suspended.clear();
  logged.length = 0;
  groupCalls = false;
  for (const u of [A, B, C]) members.add(`${FAMILY}:${u}`);
});

afterEach(() => {
  vi.useRealTimers();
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

async function session(callId: string) {
  const [row] = await t.sql<{ outcome: string | null; ended_at: Date | null; answered_at: Date | null }[]>`
    select outcome, ended_at, answered_at from comms.call_sessions where id = ${callId}`;
  return row;
}
async function states(callId: string) {
  const rows = await t.sql<{ user_id: string; state: string }[]>`
    select user_id, state from comms.call_participants where call_id = ${callId}`;
  return Object.fromEntries(rows.map((r) => [r.user_id, r.state]));
}
async function ended(callId: string) {
  return t.sql<{ payload: Record<string, unknown> }[]>`
    select payload from platform.outbox where name = 'comms.CallEnded.v1' and payload->>'callId' = ${callId}`;
}

describe("call signalling", () => {
  it("invite rings recipient", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    expect((await invite(a, callId, [B])).t).toBe("ack");
    expect(await b.waitFor((f) => f.t === "call.invite" && f.callId === callId, "invite")).toMatchObject({
      from: A,
      mode: "video",
    });
    expect(await states(callId)).toEqual({ [A]: "joined", [B]: "ringing" });
    expect(
      await t.sql`select 1 from platform.outbox where name = 'comms.CallInvited.v1' and payload->>'callId' = ${callId}`,
    ).toHaveLength(1);
  });

  it("accept then offer/answer/ice relayed", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    expect((await b.call({ t: "call.accept", callId })).t).toBe("ack");
    expect(await a.waitFor((f) => f.t === "call.accepted", "accepted")).toMatchObject({ callId, by: B });
    expect((await session(callId))?.answered_at).not.toBeNull();

    expect((await a.call({ t: "call.offer", callId, to: B, sdp: SECRET_SDP })).t).toBe("ack");
    expect(await b.waitFor((f) => f.t === "call.offer", "offer")).toMatchObject({ from: A, sdp: SECRET_SDP });
    expect((await b.call({ t: "call.answer", callId, to: A, sdp: "answer-sdp" })).t).toBe("ack");
    expect(await a.waitFor((f) => f.t === "call.answer", "answer")).toMatchObject({ from: B, sdp: "answer-sdp" });
    expect((await a.call({ t: "call.ice", callId, to: B, candidate: { candidate: "c1" } })).t).toBe("ack");
    expect(await b.waitFor((f) => f.t === "call.ice", "ice")).toMatchObject({
      from: A,
      candidate: { candidate: "c1" },
    });

    expect((await b.call({ t: "call.end", callId })).t).toBe("ack");
    await a.waitFor((f) => f.t === "call.end", "end relayed");
    expect(await session(callId)).toMatchObject({ outcome: "completed" });
    expect(await states(callId)).toEqual({ [A]: "left", [B]: "left" });
    const [event] = await ended(callId);
    expect(event?.payload).toMatchObject({ callId, familyId: FAMILY, outcome: "completed" });
  });

  it("non participant cannot relay", async () => {
    members.add(`${FAMILY}:${OUTSIDER}`);
    const a = await connect(A);
    const b = await connect(B);
    const o = await connect(OUTSIDER);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    expect(await o.call({ t: "call.offer", callId, to: A, sdp: "x" })).toMatchObject({ t: "err", code: "forbidden" });
    expect(await o.call({ t: "call.accept", callId })).toMatchObject({ t: "err", code: "forbidden" });
    expect(await a.call({ t: "call.offer", callId, to: OUTSIDER, sdp: "x" })).toMatchObject({
      t: "err",
      code: "forbidden",
    });
    expect(await a.call({ t: "call.offer", callId: randomUUID(), to: B, sdp: "x" })).toMatchObject({
      t: "err",
      code: "not_found",
    });
    await sleep(100);
    expect(o.frames.filter((f) => f.t.startsWith("call."))).toEqual([]);
  });

  it("sdp not stored (no column, no log line)", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    await a.call({ t: "call.offer", callId, to: B, sdp: SECRET_SDP });
    await a.call({ t: "call.ice", callId, to: B, candidate: SECRET_SDP });
    await b.call({ t: "call.end", callId });
    const cols = await t.sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = 'comms' and table_name in ('call_sessions', 'call_participants')`;
    expect(cols.map((c) => c.column_name).filter((n) => /sdp|candidate|ice/i.test(n))).toEqual([]);
    const dump = await t.sql`select (select json_agg(s) from comms.call_sessions s) as s,
      (select json_agg(p) from comms.call_participants p) as p,
      (select json_agg(o) from platform.outbox o) as o`;
    expect(JSON.stringify(dump)).not.toContain("SECRET-SDP-MARKER");
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain("SECRET-SDP-MARKER");
  });

  it("a frame just under 16 KB still relays (the socket closes larger ones)", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    // The socket itself caps frames; just under the cap still relays, over it is refused before relay.
    const big = await a.call({ t: "call.offer", callId, to: B, sdp: "x".repeat(16 * 1024 - 300) });
    expect(big.t).toBe("ack");
  });

  it("busy returned when callee in call", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const c = await connect(C);
    const first = randomUUID();
    await invite(a, first, [B]);
    await b.call({ t: "call.accept", callId: first });

    const second = randomUUID();
    expect((await invite(c, second, [B])).t).toBe("ack");
    expect(await c.waitFor((f) => f.t === "call.rejected", "busy")).toMatchObject({
      callId: second,
      to: B,
      reason: "busy",
    });
    expect(await session(second)).toMatchObject({ outcome: "busy" });
    expect(b.has("call.invite", second)).toBe(false);
    expect(await ended(second)).toHaveLength(1);

    // A user already in a call cannot start another.
    expect(await invite(a, randomUUID(), [C])).toMatchObject({ t: "err", code: "busy" });
  });

  it("hangup before answer cancelled", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.waitFor((f) => f.t === "call.invite", "ring");
    expect((await a.call({ t: "call.end", callId })).t).toBe("ack");
    await b.waitFor((f) => f.t === "call.cancel", "cancel");
    expect(await session(callId)).toMatchObject({ outcome: "cancelled" });
    expect(await states(callId)).toEqual({ [A]: "left", [B]: "missed" });
    expect(await calls.hasLiveCall(B)).toBe(false);
  });

  it("reject by the only callee ends declined", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.reject", callId });
    expect(await a.waitFor((f) => f.t === "call.rejected", "rejected")).toMatchObject({ to: B, reason: "declined" });
    expect(await session(callId)).toMatchObject({ outcome: "declined" });
    expect(await states(callId)).toEqual({ [A]: "left", [B]: "declined" });
  });

  it("failed report ends the call failed", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    await a.call({ t: "call.end", callId, reason: "failed" });
    expect(await session(callId)).toMatchObject({ outcome: "failed" });
    await b.waitFor((f) => f.t === "call.end", "end");
  });

  it("disconnect timeout ends failed (fake timers)", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    await b.call({ t: "call.end", callId }); // B leaves: A is the only joined participant... call over
    // Fresh call where the callee is gone and only the caller remains joined.
    const second = randomUUID();
    await invite(a, second, [B]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    a.ws.terminate();
    await vi
      .waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0), { timeout: 3000, interval: 0 })
      .catch(async () => {
        for (let i = 0; i < 200 && vi.getTimerCount() === 0; i++) await tick();
      });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(CALL_DISCONNECT_GRACE_MS + 1);
    vi.useRealTimers();
    for (let i = 0; i < 100 && !(await session(second))?.outcome; i++) await sleep(20);
    expect(await session(second)).toMatchObject({ outcome: "failed" });
    expect(b.has("call.cancel", second)).toBe(true);
  });

  it("reconnect within the grace period keeps the call", async () => {
    const a = await connect(A);
    await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    a.ws.terminate();
    for (let i = 0; i < 200 && vi.getTimerCount() === 0; i++) await tick();
    vi.useRealTimers();
    await connect(A);
    for (let i = 0; i < 50; i++) await tick();
    expect(await session(callId)).toMatchObject({ outcome: null });
  });

  it("suspended family cannot invite", async () => {
    const a = await connect(A);
    await connect(B);
    suspended.add(FAMILY);
    expect(await invite(a, randomUUID(), [B])).toMatchObject({ t: "err", code: "family_suspended" });
  });

  it("invite authz: recipients must be family members, one recipient unless group calls", async () => {
    const a = await connect(A);
    expect(await invite(a, randomUUID(), [OUTSIDER])).toMatchObject({ t: "err", code: "forbidden" });
    expect(await invite(a, randomUUID(), [B, C])).toMatchObject({ t: "err", code: "forbidden" });
    expect(await invite(a, randomUUID(), [A])).toMatchObject({ t: "err", code: "invalid" });
    expect(await a.call({ t: "call.invite", callId: randomUUID(), familyId: randomUUID(), to: [B] })).toMatchObject({
      t: "err",
      code: "forbidden",
    });
    groupCalls = true;
    expect((await invite(a, randomUUID(), [B, C])).t).toBe("ack");
  });
});
