import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { createTestDb, withTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { LocalFanout } from "../../../platform/realtime/fanout.js";
import { Hub } from "../../../platform/realtime/hub.js";
import { realtimePlugin } from "../../../platform/realtime/plugin.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { createAuthz } from "./authz.js";
import {
  bindPresenceFrames,
  createPresence,
  lastSeenBucket,
  TYPING_INTERVAL_MS,
  type PresenceService,
} from "./presence.js";
import { registerWsHandlers } from "./ws-handlers.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const FAMILY_2 = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/** AC-22: online/offline changes appear within 3 s. */
const AC22_MS = 3_000;
const DEBOUNCE_MS = 300;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class Client {
  readonly frames: Frame[] = [];
  readonly closed: Promise<void>;
  constructor(readonly ws: WebSocket) {
    ws.on("message", (d) => this.frames.push(JSON.parse((d as Buffer).toString("utf8")) as Frame));
    this.closed = new Promise((resolve) => ws.on("close", () => resolve()));
  }
  send(o: Record<string, unknown>): string {
    const id = typeof o.id === "string" ? o.id : randomUUID();
    this.ws.send(JSON.stringify({ ts: new Date().toISOString(), ...o, id }));
    return id;
  }
  async waitFor(pred: (f: Frame) => boolean, what: string, timeoutMs = AC22_MS): Promise<Frame> {
    const start = Date.now();
    for (;;) {
      const f = this.frames.find(pred);
      if (f) return f;
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
      await sleep(10);
    }
  }
  reply(id: string): Promise<Frame> {
    return this.waitFor((f) => (f.t === "ack" || f.t === "err") && f.id === id, `reply to ${id}`);
  }
  presence(userId: string): Frame[] {
    return this.frames.filter((f) => f.t === "presence" && f.userId === userId);
  }
  async close(): Promise<void> {
    this.ws.close();
    await this.closed;
  }
}

let t: OwnedTestDb;
let app: FastifyInstance;
let port: number;
let hub: Hub;
let presence: PresenceService;
let nowMs: number;
/** `${familyId}:${userId}` */
const members = new Set<string>();
const hidden = new Set<string>();
const quiet = new Set<string>();
const clients: Client[] = [];

const families = {
  isMember: async (familyId: string, userId: string) => members.has(`${familyId}:${userId}`),
};

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.drop();
});

beforeEach(async () => {
  await t.truncateAll();
  members.clear();
  hidden.clear();
  quiet.clear();
  for (const u of [A, B]) members.add(`${FAMILY}:${u}`);
  members.add(`${FAMILY_2}:${C}`);
  nowMs = Date.parse("2026-01-15T06:00:00.000Z"); // 12:00 in Dhaka
  hub = new Hub({
    verifyAccessToken: (token) => {
      if (!token.startsWith("tok:")) throw new Error("bad token");
      return { userId: token.slice(4) };
    },
    isMember: (userId, familyId) => families.isMember(familyId, userId),
    fanout: new LocalFanout(),
  });
  presence = createPresence({
    db: t.db,
    hub,
    clock: () => new Date(nowMs),
    offlineDebounceMs: DEBOUNCE_MS,
    ports: {
      listFamilyIds: async (userId) =>
        [...members].filter((m) => m.endsWith(`:${userId}`)).map((m) => m.split(":")[0]!),
      listMemberIds: async (familyId) =>
        [...members].filter((m) => m.startsWith(`${familyId}:`)).map((m) => m.split(":")[1]!),
      isHidden: async (userId) => hidden.has(userId),
      setHidden: async (userId, hide) => {
        if (hide) hidden.add(userId);
        else hidden.delete(userId);
      },
      isQuietNow: async (userId) => quiet.has(userId),
    },
  });
  const router = registerWsHandlers({
    db: t.db,
    hub,
    authz: createAuthz({ db: t.db, families }),
    typingGate: (userId, conversationId) => presence.allowTyping(userId, conversationId),
  });
  bindPresenceFrames(router, presence);
  app = Fastify();
  await app.register(realtimePlugin, { hub });
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as { port: number }).port;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  presence.stop();
  await app.close();
});

async function connect(userId: string, familyId = FAMILY): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`);
  const c = new Client(ws);
  clients.push(c);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const id = c.send({ t: "auth", token: `tok:${userId}`, deviceId: `dev-${randomUUID()}`, familyId });
  expect((await c.reply(id)).t).toBe("ack");
  return c;
}

async function row(userId: string) {
  const [r] = await t.sql<{ online: boolean; last_seen_ms: number }[]>`
    select online, (extract(epoch from last_seen_at) * 1000)::double precision as last_seen_ms
    from comms.presence_seen where user_id = ${userId}`;
  return r;
}

async function createFamily(app: TestApp, tokens: Tokens): Promise<string> {
  const res = await app.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: app.as(tokens),
    payload: { name: "রহিম পরিবার" },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>().id;
}

describe("presence and typing", () => {
  it("online frame on connect", async () => {
    const b = await connect(B);
    const started = Date.now();
    await connect(A);
    const f = await b.waitFor((x) => x.t === "presence" && x.userId === A, "A online");
    expect(Date.now() - started).toBeLessThanOrEqual(AC22_MS);
    expect(f).toMatchObject({ t: "presence", userId: A, online: true });
    expect(f.id).toBeTruthy();
    await presence.settled();
    expect(await row(A)).toMatchObject({ online: true });
    // A second device of A is not a change.
    await connect(A);
    await sleep(100);
    expect(b.presence(A)).toHaveLength(1);
  });

  it("debounced disconnect", async () => {
    const b = await connect(B);
    const a = await connect(A);
    await b.waitFor((x) => x.t === "presence" && x.userId === A, "A online");

    // A brief reconnect inside the debounce window does not flap.
    await a.close();
    await connect(A);
    await sleep(DEBOUNCE_MS * 2);
    expect(b.presence(A).map((f) => f.online)).toEqual([true]);
    expect((await presence.list(FAMILY, B)).find((i) => i.userId === A)).toMatchObject({ online: true });

    // Gone for good: offline arrives after the debounce, within AC-22.
    nowMs += 60_000;
    for (const c of clients.filter((c) => c !== b)) await c.close();
    const started = Date.now();
    await b.waitFor((x) => x.t === "presence" && x.userId === A && x.online === false, "A offline");
    expect(Date.now() - started).toBeLessThanOrEqual(AC22_MS);
    await presence.settled();
    const r = await row(A);
    expect(r?.online).toBe(false);
    expect(r?.last_seen_ms).toBe(nowMs);
    expect((await presence.list(FAMILY, B)).find((i) => i.userId === A)).toEqual({
      userId: A,
      online: false,
      lastSeenBucket: "now",
      quietNow: false,
    });
  });

  it("hidden user shows offline", async () => {
    hidden.add(A);
    quiet.add(A);
    const b = await connect(B);
    const a = await connect(A);
    await sleep(200);
    await presence.settled();
    expect(b.presence(A)).toEqual([]);
    expect((await presence.list(FAMILY, B)).find((i) => i.userId === A)).toEqual({
      userId: A,
      online: false,
      lastSeenBucket: "earlier",
      quietNow: true,
    });
    // The user sees their own real state.
    expect((await presence.list(FAMILY, A)).find((i) => i.userId === A)).toMatchObject({ online: true });

    // `presence.hide {hidden:false}` stores the preference and broadcasts the real state.
    const show = a.send({ t: "presence.hide", hidden: false });
    expect(await a.reply(show)).toMatchObject({ t: "ack" });
    expect(hidden.has(A)).toBe(false);
    expect(await b.waitFor((x) => x.t === "presence" && x.userId === A, "A shown")).toMatchObject({ online: true });

    const hide = a.send({ t: "presence.hide", hidden: true });
    expect(await a.reply(hide)).toMatchObject({ t: "ack" });
    expect(hidden.has(A)).toBe(true);
    await b.waitFor((x) => x.t === "presence" && x.userId === A && x.online === false, "A hidden");

    // Leaving while hidden announces nothing.
    const before = b.presence(A).length;
    await a.close();
    await sleep(DEBOUNCE_MS * 2);
    await presence.settled();
    expect(b.presence(A)).toHaveLength(before);
    expect(await row(A)).toMatchObject({ online: false });
  });

  it("lastSeenBucket mapping with fake clock", async () => {
    // Dhaka is UTC+6: 2026-01-15T06:00Z is 12:00 there.
    const now = new Date("2026-01-15T06:00:00.000Z");
    const at = (iso: string) => lastSeenBucket(new Date(iso), now);
    expect(lastSeenBucket(null, now)).toBe("earlier");
    expect(at("2026-01-15T05:57:00.000Z")).toBe("now");
    expect(at("2026-01-15T07:00:00.000Z")).toBe("now"); // clock skew: future counts as now
    expect(at("2026-01-15T03:00:00.000Z")).toBe("today_morning"); // 09:00
    expect(at("2026-01-14T18:00:00.000Z")).toBe("today_morning"); // 00:00 today in Dhaka
    expect(at("2026-01-14T17:59:00.000Z")).toBe("yesterday"); // 23:59 yesterday in Dhaka
    expect(at("2026-01-13T18:00:00.000Z")).toBe("yesterday");
    expect(at("2026-01-13T17:59:00.000Z")).toBe("earlier");
    const evening = new Date("2026-01-15T17:00:00.000Z"); // 23:00 in Dhaka
    expect(lastSeenBucket(new Date("2026-01-15T06:30:00.000Z"), evening)).toBe("today_noon"); // 12:30
    expect(lastSeenBucket(new Date("2026-01-15T10:59:00.000Z"), evening)).toBe("today_noon"); // 16:59
    expect(lastSeenBucket(new Date("2026-01-15T11:00:00.000Z"), evening)).toBe("today_evening"); // 17:00

    // Through the service: A leaves at 12:00 Dhaka; the bucket moves as the fake clock advances.
    const a = await connect(A);
    await a.close();
    await sleep(DEBOUNCE_MS * 2);
    await presence.settled();
    const bucket = async () => (await presence.list(FAMILY, B)).find((i) => i.userId === A)?.lastSeenBucket;
    expect(await bucket()).toBe("now");
    nowMs += 6 * 60 * 60 * 1000; // 18:00
    expect(await bucket()).toBe("today_noon");
    nowMs += 24 * 60 * 60 * 1000;
    expect(await bucket()).toBe("yesterday");
    nowMs += 24 * 60 * 60 * 1000;
    expect(await bucket()).toBe("earlier");
    // Never connected: earlier.
    expect((await presence.list(FAMILY, A)).find((i) => i.userId === B)?.lastSeenBucket).toBe("earlier");
  });

  it("typing rate limit drops", async () => {
    const [conv] = await t.sql<{ id: string }[]>`
      insert into comms.conversations (family_id, kind) values (${FAMILY}, 'group') returning id`;
    for (const u of [A, B])
      await t.sql`insert into comms.conversation_members (conversation_id, user_id) values (${conv!.id}, ${u})`;
    const a = await connect(A);
    const b = await connect(B);
    const ids = [0, 1, 2].map(() => a.send({ t: "typing", conversationId: conv!.id }));
    // Dropped frames are still acknowledged, silently.
    for (const id of ids) expect(await a.reply(id)).toMatchObject({ t: "ack" });
    await b.waitFor((x) => x.t === "typing", "typing");
    await sleep(150);
    expect(b.frames.filter((x) => x.t === "typing")).toHaveLength(1);

    nowMs += 1_999;
    expect(await a.reply(a.send({ t: "typing", conversationId: conv!.id }))).toMatchObject({ t: "ack" });
    await sleep(150);
    expect(b.frames.filter((x) => x.t === "typing")).toHaveLength(1);

    nowMs += 1;
    a.send({ t: "typing", conversationId: conv!.id });
    const deadline = Date.now() + AC22_MS;
    while (b.frames.filter((x) => x.t === "typing").length < 2 && Date.now() < deadline) await sleep(10);
    expect(b.frames.filter((x) => x.t === "typing")).toHaveLength(2);
    // Another user in the same conversation has their own allowance.
    expect(await presence.allowTyping(B, conv!.id)).toBe(true);

    hidden.add(A);
    nowMs += TYPING_INTERVAL_MS;
    expect(await a.reply(a.send({ t: "typing", conversationId: conv!.id }))).toMatchObject({ t: "ack" });
    expect(b.frames.filter((x) => x.t === "typing")).toHaveLength(2);
  });

  it("presence only visible to same-family members", async () => {
    const b = await connect(B);
    const c = await connect(C, FAMILY_2);
    await connect(A);
    await b.waitFor((x) => x.t === "presence" && x.userId === A, "A online at B");
    await sleep(150);
    expect(c.presence(A)).toEqual([]);
    expect((await presence.list(FAMILY, B)).map((i) => i.userId).sort()).toEqual([A, B]);
  });

  it("broadcasts the offline state when a family member hides presence in Settings", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      try {
        const owner = await t.login("01711111111");
        const viewer = await t.login("01722222222");
        const familyId = await createFamily(t, owner);
        const invite = await t.app.inject({
          method: "POST",
          url: `/v1/families/${familyId}/invites`,
          headers: t.as(owner),
          payload: { role: "viewer" },
        });
        expect(invite.statusCode).toBe(201);
        const joined = await t.app.inject({
          method: "POST",
          url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
          headers: t.as(viewer),
        });
        expect(joined.statusCode).toBe(200);

        const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
        const open = async (tokens: Tokens): Promise<Client> => {
          const socket = new WebSocket(`${address.replace("http:", "ws:")}/v1/ws`);
          const client = new Client(socket);
          await new Promise<void>((resolve, reject) => {
            socket.once("open", resolve);
            socket.once("error", reject);
          });
          const id = client.send({ t: "auth", token: tokens.accessToken, deviceId: randomUUID(), familyId });
          expect(await client.reply(id)).toMatchObject({ t: "ack" });
          return client;
        };
        const recipient = await open(viewer);
        await open(owner);
        const online = await recipient.waitFor((f) => f.t === "presence" && f.online === true, "owner online");

        const response = await t.app.inject({
          method: "PUT",
          url: "/v1/me/notification-preferences",
          headers: t.as(owner),
          payload: { hidePresence: true },
        });
        expect(response.statusCode).toBe(200);
        expect(
          await recipient.waitFor(
            (f) => f.t === "presence" && f.userId === online.userId && f.online === false,
            "owner hidden",
          ),
        ).toMatchObject({ online: false });
      } finally {
        await t.close();
      }
    });
  });
});

describe("GET /v1/families/:familyId/presence", () => {
  it("presence only visible to same-family members", async () => {
    await withTestDb(async ({ db, sql }) => {
      const app = await buildTestApp({ db, sql });
      const owner = await app.login("01711111111");
      const stranger = await app.login("01722222222");
      const familyId = await createFamily(app, owner);
      const ownerId = JSON.parse(Buffer.from(owner.accessToken.split(".")[1]!, "base64url").toString()).sub as string;

      const res = await app.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/presence`,
        headers: app.as(owner),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        items: [{ userId: ownerId, online: false, lastSeenBucket: "earlier", quietNow: false }],
      });

      const denied = await app.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/presence`,
        headers: app.as(stranger),
      });
      expect(denied.statusCode).toBe(404);
      expect(denied.json().error.code).toBe("not_found");
      await app.close();
    });
  });
});
