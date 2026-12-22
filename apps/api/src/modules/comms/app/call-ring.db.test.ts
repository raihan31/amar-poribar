import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import type { SendOptions } from "../../../platform/jobs/jobs.js";
import { PgFanout } from "../../../platform/realtime/fanout.js";
import { Hub } from "../../../platform/realtime/hub.js";
import { realtimePlugin } from "../../../platform/realtime/plugin.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { createNotifier } from "../../notifications/app/notifier.js";
import { readPreferences } from "../../notifications/app/preferences.js";
import { FakePushSender } from "../../notifications/infra/fake-sender.js";
import { createAuthz } from "./authz.js";
import { CALL_RING_TIMEOUT_JOB, createCallRing, RING_TIMEOUT_SECONDS, type CallRing } from "./call-ring.js";
import { runCallRetention } from "./call-retention.js";
import { bindCallFrames, type CallsService } from "./calls.js";
import { registerWsHandlers } from "./ws-handlers.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
// 06:00 UTC is 12:00 in Dhaka; 18:00 UTC is 00:00 in Dhaka (quiet hours).
const NOON = new Date("2026-01-15T06:00:00.000Z");
const MIDNIGHT = new Date("2026-01-15T18:00:00.000Z");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
      await sleep(10);
    }
  }
  async call(o: Record<string, unknown>): Promise<Frame> {
    const id = this.send(o);
    return this.waitFor((f) => (f.t === "ack" || f.t === "err") && f.id === id, `reply to ${id}`);
  }
}

let t: OwnedTestDb;
let app: FastifyInstance;
let port: number;
let hub: Hub;
let calls: CallsService;
let ring: CallRing;
let sender: FakePushSender;
let now = NOON;
const queued: { name: string; data: { callId: string }; opts: SendOptions }[] = [];
const members = new Set<string>();
const pushTargets = new Set<string>();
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
  const router = registerWsHandlers({ db: t.db, hub, authz, assertFamilyWritable: async () => {} });
  sender = new FakePushSender(() => now);
  const notifier = createNotifier({
    db: t.db,
    sender,
    hub,
    clock: () => now,
    getPreferences: (id) => readPreferences(t.db, id),
    identity: {
      getProfile: async (id) => ({
        name: id === A ? "Rina" : "X",
        locale: "en",
        numeralStyle: "latin",
        simpleMode: false,
      }),
      listPushTargets: async (ids) =>
        ids
          .filter((id) => pushTargets.has(id))
          .map((userId) => ({
            userId,
            deviceId: `dev-${userId.slice(0, 2)}`,
            platform: "android",
            fcmToken: `tok-${userId.slice(0, 2)}`,
            locale: "en",
          })),
      removeDeviceToken: async () => {},
    },
  });
  const bus = new EventBus();
  ring = createCallRing({
    db: t.db,
    bus,
    clock: () => now,
    hub,
    jobs: {
      send: async (name, data, opts) => {
        queued.push({ name, data: data as { callId: string }, opts: opts ?? {} });
        return "job";
      },
    },
    notify: (input) => notifier.notify(input),
    getUserName: async (id) => (id === A ? "Rina" : "Other"),
    onError: (err) => {
      throw err;
    },
  });
  calls = bindCallFrames(router, {
    db: t.db,
    bus,
    clock: () => now,
    hub,
    authz,
    onRinging: (info) => ring.onRinging(info),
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
  pushTargets.clear();
  queued.length = 0;
  sender.clear();
  now = NOON;
  for (const u of [A, B, C]) members.add(`${FAMILY}:${u}`);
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
  await c.call({ t: "auth", token: `tok:${userId}`, deviceId: `d-${userId}`, familyId: FAMILY });
  return c;
}

const invite = (c: Client, callId: string, to: string[]) => c.call({ t: "call.invite", callId, familyId: FAMILY, to });

async function session(callId: string) {
  const [row] = await t.sql<{ outcome: string | null; ended_at: Date | null }[]>`
    select outcome, ended_at from comms.call_sessions where id = ${callId}`;
  return row;
}
async function states(callId: string) {
  const rows = await t.sql<{ user_id: string; state: string }[]>`
    select user_id, state from comms.call_participants where call_id = ${callId}`;
  return Object.fromEntries(rows.map((r) => [r.user_id, r.state]));
}
const inbox = (userId: string, kind: string) =>
  t.sql`select 1 from notifications.inbox_items where user_id = ${userId} and kind = ${kind}`;

describe("call ring", () => {
  it("offline callee receives high priority calls-channel push", async () => {
    pushTargets.add(B);
    const a = await connect(A);
    const callId = randomUUID();
    expect((await invite(a, callId, [B])).t).toBe("ack");
    const [msg] = sender.messages();
    expect(msg).toMatchObject({ priority: "high", androidChannelId: "calls", ttlSeconds: 45 });
    expect(msg?.data).toMatchObject({ callId, callerId: A, callerName: "Rina" });
    expect(msg?.data.startedAt).toBe(NOON.toISOString());
    expect(await inbox(B, "call_incoming")).toHaveLength(0);
    expect(queued).toEqual([
      { name: CALL_RING_TIMEOUT_JOB, data: { callId }, opts: { startAfter: 45, singletonKey: callId } },
    ]);
  });

  it("online callee gets the frame and no push", async () => {
    pushTargets.add(B);
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.waitFor((f) => f.t === "call.invite" && f.callId === callId, "invite");
    expect(sender.messages()).toHaveLength(0);
  });

  it("quiet hours do not suppress", async () => {
    now = MIDNIGHT;
    pushTargets.add(B);
    const a = await connect(A);
    await invite(a, randomUUID(), [B]);
    expect(sender.messages()[0]).toMatchObject({ priority: "high", androidChannelId: "calls" });
    expect(sender.messages()[0]?.data.quiet).not.toBe("1");
  });

  it("ring timeout at 45s marks missed and notifies", async () => {
    pushTargets.add(B);
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    expect(RING_TIMEOUT_SECONDS).toBe(45);
    now = new Date(NOON.getTime() + 45_000);
    await ring.expire(callId);
    expect(await session(callId)).toMatchObject({ outcome: "missed" });
    expect(await states(callId)).toEqual({ [A]: "left", [B]: "missed" });
    expect(await inbox(B, "call_missed")).toHaveLength(1);
    await a.waitFor((f) => f.t === "call.end" && f.callId === callId, "caller told");
    await b.waitFor((f) => f.t === "call.cancel" && f.callId === callId, "cancel");
    const outbox =
      await t.sql`select 1 from platform.outbox where name = 'comms.CallEnded.v1' and payload->>'outcome' = 'missed'`;
    expect(outbox).toHaveLength(1);
    // Running the job twice changes nothing.
    await ring.expire(callId);
    expect(await inbox(B, "call_missed")).toHaveLength(1);
  });

  it("accept before timeout cancels job", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    await b.call({ t: "call.accept", callId });
    now = new Date(NOON.getTime() + 45_000);
    await ring.expire(callId);
    expect(await session(callId)).toMatchObject({ outcome: null, ended_at: null });
    expect(await states(callId)).toEqual({ [A]: "joined", [B]: "joined" });
    expect(await inbox(B, "call_missed")).toHaveLength(0);
  });

  it("call.cancel sent", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    now = new Date(NOON.getTime() + 45_000);
    await ring.expire(callId);
    expect(await b.waitFor((f) => f.t === "call.cancel", "cancel")).toMatchObject({ callId });
  });

  it("busy outcome", async () => {
    const a = await connect(A);
    const b = await connect(B);
    const c = await connect(C);
    const first = randomUUID();
    await invite(a, first, [B]);
    await b.call({ t: "call.accept", callId: first });
    const second = randomUUID();
    await invite(c, second, [B]);
    expect(await c.waitFor((f) => f.t === "call.rejected", "busy")).toMatchObject({ reason: "busy", to: B });
    expect(await session(second)).toMatchObject({ outcome: "busy" });
    expect(queued.filter((q) => q.data.callId === second)).toHaveLength(0);
  });

  it("GET state is for participants only", async () => {
    const a = await connect(A);
    const callId = randomUUID();
    await invite(a, callId, [B]);
    now = new Date(NOON.getTime() + 10_000);
    await ring.expire(callId);
    expect(await session(callId)).toMatchObject({ outcome: null });
    expect(await ring.getState(callId, B)).toEqual({
      callId,
      state: "ringing",
      initiator: A,
      startedAt: NOON.toISOString(),
      ringExpiresAt: new Date(NOON.getTime() + 45_000).toISOString(),
    });
    expect(await ring.getState(callId, C)).toBeNull();
  });

  it("retention deletes after 90 days", async () => {
    const old = randomUUID();
    const recent = randomUUID();
    const ongoing = randomUUID();
    const day = 86_400_000;
    for (const [id, ended] of [
      [old, new Date(NOON.getTime() - 91 * day)],
      [recent, new Date(NOON.getTime() - 89 * day)],
      [ongoing, null],
    ] as const) {
      await t.sql`insert into comms.call_sessions (id, family_id, initiator_id, started_at, ended_at, outcome)
        values (${id}, ${FAMILY}, ${A}, ${new Date(NOON.getTime() - 92 * day).toISOString()}::timestamptz, ${ended?.toISOString() ?? null}::timestamptz, ${ended ? "completed" : null})`;
      await t.sql`insert into comms.call_participants (call_id, user_id, state) values (${id}, ${A}, 'left')`;
    }
    expect(await runCallRetention(t.db, NOON)).toBe(1);
    const left = await t.sql<{ id: string }[]>`select id from comms.call_sessions`;
    expect(left.map((r) => r.id).sort()).toEqual([recent, ongoing].sort());
    expect(await t.sql`select 1 from comms.call_participants where call_id = ${old}`).toHaveLength(0);
  });
});
