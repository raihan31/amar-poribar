import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { PgFanout } from "../../../platform/realtime/fanout.js";
import { Hub } from "../../../platform/realtime/hub.js";
import { realtimePlugin } from "../../../platform/realtime/plugin.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { createAuthz } from "./authz.js";
import { registerWsHandlers, type CommsWsRouter } from "./ws-handlers.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const FAMILY_2 = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** An in-process socket client of the real hub. */
class Client {
  readonly frames: Frame[] = [];
  constructor(readonly ws: WebSocket) {
    ws.on("message", (d) => this.frames.push(JSON.parse((d as Buffer).toString("utf8")) as Frame));
  }
  send(o: Record<string, unknown>): string {
    const id = typeof o.id === "string" ? o.id : randomUUID();
    this.ws.send(JSON.stringify({ ts: new Date().toISOString(), ...o, id }));
    return id;
  }
  async waitFor(pred: (f: Frame) => boolean, what: string, timeoutMs = 3000): Promise<Frame> {
    const start = Date.now();
    for (;;) {
      const f = this.frames.find(pred);
      if (f) return f;
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
      await sleep(15);
    }
  }
  /** The `ack` or `err` answering the client frame `id`. */
  reply(id: string): Promise<Frame> {
    return this.waitFor((f) => (f.t === "ack" || f.t === "err") && f.id === id, `reply to ${id}`);
  }
}

let t: OwnedTestDb;
let app: FastifyInstance;
let port: number;
let fanout: PgFanout;
let router: CommsWsRouter;
/** `${familyId}:${userId}`; mutated by tests to change membership "at that moment". */
const members = new Set<string>();
const clients: Client[] = [];

beforeAll(async () => {
  t = await createTestDb();
  fanout = new PgFanout(t.sql);
  const families = { isMember: async (familyId: string, userId: string) => members.has(`${familyId}:${userId}`) };
  const hub = new Hub({
    verifyAccessToken: (token) => {
      if (!token.startsWith("tok:")) throw new Error("bad token");
      return { userId: token.slice(4) };
    },
    isMember: (userId, familyId) => families.isMember(familyId, userId),
    fanout,
  });
  router = registerWsHandlers({ db: t.db, hub, authz: createAuthz({ db: t.db, families }) });
  app = Fastify();
  await app.register(realtimePlugin, { hub });
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as { port: number }).port;
});

afterAll(async () => {
  await app.close();
  await t.drop();
});

beforeEach(async () => {
  await t.truncateAll();
  members.clear();
  for (const u of [A, B, C, D]) members.add(`${FAMILY}:${u}`);
});

afterEach(() => {
  for (const c of clients.splice(0)) c.ws.terminate();
});

async function connect(userId: string, familyId = FAMILY): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`);
  const c = new Client(ws);
  clients.push(c);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const id = c.send({ t: "auth", token: `tok:${userId}`, deviceId: `dev-${userId}`, familyId });
  expect((await c.reply(id)).t).toBe("ack");
  return c;
}

/** A conversation with the given current members; `left` members have `left_at` set. */
async function conversation(
  familyId: string,
  current: string[],
  opts: { left?: string[]; kind?: "group" | "direct" } = {},
): Promise<string> {
  const kind = opts.kind ?? "group";
  const directKey = kind === "direct" ? [...current].sort().join(":") : null;
  const [row] = await t.sql<{ id: string }[]>`
    insert into comms.conversations (family_id, kind, direct_key) values (${familyId}, ${kind}, ${directKey})
    returning id`;
  const id = row!.id;
  for (const u of current)
    await t.sql`insert into comms.conversation_members (conversation_id, user_id) values (${id}, ${u})`;
  for (const u of opts.left ?? [])
    await t.sql`insert into comms.conversation_members (conversation_id, user_id, left_at) values (${id}, ${u}, now())`;
  return id;
}

describe("comms websocket handlers", () => {
  it("frame from non-member gets forbidden", async () => {
    const conv = await conversation(FAMILY, [A, B]);
    const a = await connect(A);
    // Removed from the family after the socket authenticated: the next frame is re-checked.
    members.delete(`${FAMILY}:${A}`);
    const typing = a.send({ t: "typing", conversationId: conv });
    expect(await a.reply(typing)).toMatchObject({ t: "err", id: typing, code: "forbidden" });
    const read = a.send({ t: "msg.read", conversationId: conv, upTo: randomUUID() });
    expect(await a.reply(read)).toMatchObject({ t: "err", code: "forbidden" });
    const hide = a.send({ t: "presence.hide", hidden: true });
    expect(await a.reply(hide)).toMatchObject({ t: "err", code: "forbidden" });
    const call = a.send({ t: "call.invite", callId: randomUUID() });
    expect(await a.reply(call)).toMatchObject({ t: "err", code: "forbidden" });
  });

  it("unknown frame type ignored", async () => {
    const a = await connect(A);
    const unknown = a.send({ t: "comms.nonsense", conversationId: randomUUID() });
    const ping = a.send({ t: "ping" });
    await a.waitFor((f) => f.t === "pong", "pong");
    await sleep(100);
    expect(a.frames.filter((f) => f.id === unknown)).toEqual([]);
    expect(a.frames.filter((f) => f.t === "err")).toEqual([]);
    expect(ping).toBeTruthy();
  });

  it("typing from member is broadcast to other members only", async () => {
    // B is in the conversation, C is in the family but not the conversation, D left it.
    const conv = await conversation(FAMILY, [A, B], { left: [D] });
    const a = await connect(A);
    const b = await connect(B);
    const c = await connect(C);
    const d = await connect(D);
    const id = a.send({ t: "typing", conversationId: conv });
    expect(await a.reply(id)).toMatchObject({ t: "ack", id });
    const got = await b.waitFor((f) => f.t === "typing", "typing at B");
    expect(got).toMatchObject({ t: "typing", conversationId: conv, userId: A });
    expect(got.id).toBeTruthy();
    expect(got.ts).toBeTruthy();
    await sleep(150);
    expect(a.frames.filter((f) => f.t === "typing")).toEqual([]);
    expect(c.frames.filter((f) => f.t === "typing")).toEqual([]);
    expect(d.frames.filter((f) => f.t === "typing")).toEqual([]);
  });

  it("typing in a conversation the sender left is not_found", async () => {
    const conv = await conversation(FAMILY, [B], { left: [A] });
    const a = await connect(A);
    const id = a.send({ t: "typing", conversationId: conv });
    expect(await a.reply(id)).toMatchObject({ t: "err", code: "not_found" });
  });

  it("msg.read for foreign conversation not_found", async () => {
    // Another family's conversation, even one A belongs to there, is not visible on a FAMILY socket.
    members.add(`${FAMILY_2}:${A}`);
    const foreign = await conversation(FAMILY_2, [A, D]);
    const notMine = await conversation(FAMILY, [B, C], { kind: "direct" });
    const missing = randomUUID();
    const a = await connect(A);
    for (const conversationId of [foreign, notMine, missing]) {
      const id = a.send({ t: "msg.read", conversationId, upTo: randomUUID() });
      expect(await a.reply(id)).toMatchObject({ t: "err", id, code: "not_found" });
    }
  });

  it("malformed frame is invalid", async () => {
    const a = await connect(A);
    const id = a.send({ t: "typing", conversationId: "not-a-uuid" });
    expect(await a.reply(id)).toMatchObject({ t: "err", code: "invalid" });
  });

  it("frames are acknowledged once a later task binds their implementation", async () => {
    const conv = await conversation(FAMILY, [A, B]);
    const a = await connect(A);
    const unbound = a.send({ t: "msg.read", conversationId: conv, upTo: randomUUID() });
    expect(await a.reply(unbound)).toMatchObject({ t: "err", code: "invalid" });

    const seen: { conversationId?: string; userId: string }[] = [];
    router.handle("msg.read", ({ session, conversation: c }) => {
      seen.push({ conversationId: c?.id, userId: session.userId });
    });
    const bound = a.send({ t: "msg.read", conversationId: conv, upTo: randomUUID() });
    expect(await a.reply(bound)).toMatchObject({ t: "ack", id: bound });
    expect(seen).toEqual([{ conversationId: conv, userId: A }]);
  });
});
