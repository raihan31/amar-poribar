import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";

type Frame = { t: string; id?: string } & Record<string, unknown>;
type Sent = { items: { nudgeId: string; recipientId: string; state: string; quietNow: boolean }[] };
type Push = { token: string; priority: string; androidChannelId: string; data: Record<string, string> };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const userIdOf = (u: Tokens) =>
  (JSON.parse(Buffer.from(u.accessToken.split(".")[1] ?? "", "base64url").toString()) as { sub: string }).sub;

/** A family with owner A, members B and C and viewer V; nobody is connected and nobody has a device. */
interface World {
  t: TestApp;
  sql: Sql;
  familyId: string;
  a: Tokens;
  b: Tokens;
  c: Tokens;
  v: Tokens;
  ids: { a: string; b: string; c: string; v: string };
  sockets: WebSocket[];
}

async function join(t: TestApp, owner: Tokens, familyId: string, who: Tokens, role: string) {
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  expect(invite.statusCode, invite.body).toBe(201);
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(who),
  });
  expect(res.statusCode).toBe(200);
}

async function named(t: TestApp, u: Tokens, name: string, locale: "bn" | "en" = "bn") {
  const res = await t.app.inject({ method: "PATCH", url: "/v1/me", headers: t.as(u), payload: { name, locale } });
  expect(res.statusCode).toBe(200);
}

async function world(db: Parameters<typeof buildTestApp>[0]["db"], sql: Sql): Promise<World> {
  const t = await buildTestApp({ db, sql, dbLimiter: true });
  const a = await t.login("01711111111");
  const b = await t.login("01722222222");
  const c = await t.login("01733333333");
  const v = await t.login("01744444444");
  await named(t, a, "আব্বু");
  await named(t, b, "আম্মু");
  const created = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(a),
    payload: { name: "রহিম পরিবার" },
  });
  expect(created.statusCode).toBe(201);
  const familyId = created.json<{ id: string }>().id;
  await sql`update families.families set member_limit = 4 where id = ${familyId}`;
  await join(t, a, familyId, b, "member");
  await join(t, a, familyId, c, "member");
  await join(t, a, familyId, v, "viewer");
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  return {
    t,
    sql,
    familyId,
    a,
    b,
    c,
    v,
    ids: { a: userIdOf(a), b: userIdOf(b), c: userIdOf(c), v: userIdOf(v) },
    sockets: [],
  };
}

async function done(w: World) {
  for (const s of w.sockets) s.terminate();
  await w.t.close();
}

function send(w: World, from: Tokens, body: Record<string, unknown>) {
  return w.t.app.inject({
    method: "POST",
    url: `/v1/families/${w.familyId}/nudges`,
    headers: w.t.as(from),
    payload: { phraseId: "come_eat", intensity: "medium", source: "manual", sourceRef: null, ...body },
  });
}

/** Opens an authenticated socket for `u` and returns the frames it receives. */
async function connect(
  w: World,
  u: Tokens,
): Promise<{ frames: Frame[]; waitFor(t: string, timeoutMs?: number): Promise<Frame> }> {
  const port = (w.t.app.server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`);
  w.sockets.push(ws);
  const frames: Frame[] = [];
  ws.on("message", (d) => frames.push(JSON.parse((d as Buffer).toString("utf8")) as Frame));
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const id = randomUUID();
  ws.send(
    JSON.stringify({
      t: "auth",
      id,
      ts: new Date().toISOString(),
      token: u.accessToken,
      deviceId: `dev-${userIdOf(u)}`,
      familyId: w.familyId,
    }),
  );
  const waitFor = async (type: string, timeoutMs = 3000): Promise<Frame> => {
    const start = Date.now();
    for (;;) {
      const f = frames.find((x) => x.t === type);
      if (f) return f;
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${type}`);
      await sleep(5);
    }
  };
  expect((await waitFor("ack")).id).toBe(id);
  return { frames, waitFor };
}

async function device(w: World, u: Tokens, token: string) {
  const res = await w.t.app.inject({
    method: "PUT",
    url: `/v1/me/devices/dev-${token}`,
    headers: w.t.as(u),
    payload: { platform: "android", fcmToken: token, appVersion: "1.0.0", locale: "bn" },
  });
  expect(res.statusCode).toBe(200);
}

const pushes = async (w: World) => (await w.t.app.inject({ method: "GET", url: "/test/push-sink" })).json<Push[]>();

/** Fixed rate windows start on the minute; keep a test's sends inside one window. */
async function awayFromMinuteEdge() {
  while (new Date().getSeconds() >= 50) await sleep(250);
}

/** Pre-fills the limiter's current window for a sender→recipient pair (as if `count` buzzes were sent). */
async function seedLimit(sql: Sql, sender: string, recipient: string, window: "min" | "hour", count: number) {
  const seconds = window === "min" ? 60 : 3600;
  await sql`
    insert into platform.rate_limits (key, window_start, count)
    values (${`nudge:${sender}:${recipient}:${window}|${seconds}`},
            to_timestamp(floor(extract(epoch from now()) / ${seconds}) * ${seconds}), ${count})`;
}

const nudgeRows = (sql: Sql) =>
  sql<{ id: string; recipient_id: string; state: string; delivered_at: Date | null; intensity: string }[]>`
    select id, recipient_id, state, delivered_at, intensity from comms.nudges order by created_at, id`;

describe("send a buzz (db)", () => {
  it("connected recipient gets nudge frame within 2000ms and state delivered", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const b = await connect(w, w.b);
      const started = Date.now();
      const res = await send(w, w.a, { recipientIds: [w.ids.b], intensity: "strong" });
      expect(res.statusCode).toBe(201);
      const frame = await b.waitFor("nudge", 2000);
      // NFR-17: socket delivery well inside 2 s.
      expect(Date.now() - started).toBeLessThan(2000);
      const { items } = res.json<Sent>();
      expect(items).toEqual([
        { nudgeId: expect.any(String), recipientId: w.ids.b, state: "delivered", quietNow: false },
      ]);
      expect(frame).toMatchObject({
        t: "nudge",
        nudgeId: items[0]!.nudgeId,
        from: { id: w.ids.a, name: "আব্বু" },
        phraseId: "come_eat",
        phrase: "খেতে আসুন",
        intensity: "strong",
        quiet: false,
      });
      const rows = await nudgeRows(sql);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: items[0]!.nudgeId, state: "delivered", intensity: "strong" });
      expect(rows[0]!.delivered_at).not.toBeNull();
      // Socket delivery skips push (FR-NOTIF-07).
      expect(await pushes(w)).toEqual([]);
      const events = await sql<{ payload: { nudgeId: string; recipientId: string } }[]>`
        select payload from platform.outbox where name = 'comms.NudgeSent.v1'`;
      expect(events.map((e) => [e.payload.nudgeId, e.payload.recipientId])).toEqual([[items[0]!.nudgeId, w.ids.b]]);
      await done(w);
    });
  });

  it("offline recipient gets high priority data push on nudge channel", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await device(w, w.b, "tok-b");
      const res = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(res.statusCode).toBe(201);
      const [item] = res.json<Sent>().items;
      expect(item).toMatchObject({ recipientId: w.ids.b, state: "sent", quietNow: false });
      const sink = await pushes(w);
      expect(sink).toHaveLength(1);
      expect(sink[0]).toMatchObject({ token: "tok-b", priority: "high", androidChannelId: "nudge" });
      expect(sink[0]!.data).toMatchObject({
        kind: "nudge",
        nudgeId: item!.nudgeId,
        senderId: w.ids.a,
        senderName: "আব্বু",
        phraseId: "come_eat",
        phrase: "খেতে আসুন",
        intensity: "medium",
        quiet: "0",
      });
      expect((await nudgeRows(sql))[0]).toMatchObject({ state: "sent", delivered_at: null });
      const inbox = await sql`select kind, title, body from notifications.inbox_items where user_id = ${w.ids.b}`;
      expect(inbox).toEqual([{ kind: "nudge", title: "আব্বু", body: "খেতে আসুন" }]);
      await done(w);
    });
  });

  it("quiet recipient gets normal priority on alerts channel with quiet=1", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await device(w, w.b, "tok-b");
      // The test clock is 12:00 in Dhaka.
      const prefs = await w.t.app.inject({
        method: "PUT",
        url: "/v1/me/notification-preferences",
        headers: w.t.as(w.b),
        payload: { quietStart: "11:00", quietEnd: "13:00" },
      });
      expect(prefs.statusCode).toBe(200);
      const res = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(res.statusCode).toBe(201);
      expect(res.json<Sent>().items[0]).toMatchObject({ state: "sent", quietNow: true });
      const sink = await pushes(w);
      expect(sink).toHaveLength(1);
      expect(sink[0]).toMatchObject({ token: "tok-b", priority: "normal", androidChannelId: "alerts" });
      expect(sink[0]!.data.quiet).toBe("1");
      // AC-16: quiet hours keep the inbox item.
      const inbox = await sql`select kind from notifications.inbox_items where user_id = ${w.ids.b}`;
      expect(inbox).toEqual([{ kind: "nudge" }]);

      // A connected quiet recipient gets the frame with quiet=true (no vibration, no speech).
      const b = await connect(w, w.b);
      const again = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(again.json<Sent>().items[0]).toMatchObject({ state: "delivered", quietNow: true });
      expect((await b.waitFor("nudge")).quiet).toBe(true);
      await done(w);
    });
  });

  it("4th buzz in a minute 429", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await awayFromMinuteEdge();
      for (let i = 0; i < 3; i++) expect((await send(w, w.a, { recipientIds: [w.ids.b] })).statusCode).toBe(201);
      const res = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(res.statusCode).toBe(429);
      const body = res.json<{ error: { code: string; details: { recipientId: string; retryAfterSeconds: number } } }>();
      expect(body.error.code).toBe("nudge_rate_limited");
      expect(body.error.details.recipientId).toBe(w.ids.b);
      expect(body.error.details.retryAfterSeconds).toBeGreaterThan(0);
      expect(body.error.details.retryAfterSeconds).toBeLessThanOrEqual(60);
      expect(res.headers["retry-after"]).toBe(String(body.error.details.retryAfterSeconds));
      expect(await nudgeRows(sql)).toHaveLength(3);
      // The limit is per sender→recipient: A can still buzz C, and C can still buzz B.
      expect((await send(w, w.a, { recipientIds: [w.ids.c] })).statusCode).toBe(201);
      expect((await send(w, w.c, { recipientIds: [w.ids.b] })).statusCode).toBe(201);
      await done(w);
    });
  });

  it("21st in an hour 429", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await awayFromMinuteEdge();
      await seedLimit(sql, w.ids.a, w.ids.b, "hour", 19);
      expect((await send(w, w.a, { recipientIds: [w.ids.b] })).statusCode).toBe(201);
      const res = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(res.statusCode).toBe(429);
      const body = res.json<{ error: { code: string; details: { recipientId: string; retryAfterSeconds: number } } }>();
      expect(body.error.code).toBe("nudge_rate_limited");
      expect(body.error.details.recipientId).toBe(w.ids.b);
      expect(body.error.details.retryAfterSeconds).toBeLessThanOrEqual(3600);
      expect(await nudgeRows(sql)).toHaveLength(1);
      await done(w);
    });
  });

  it("all-or-nothing on multi recipients", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await awayFromMinuteEdge();
      await device(w, w.c, "tok-c");
      const c = await connect(w, w.c);
      await seedLimit(sql, w.ids.a, w.ids.b, "min", 3);
      const res = await send(w, w.a, { recipientIds: [w.ids.c, w.ids.b] });
      expect(res.statusCode).toBe(429);
      expect(res.json<{ error: { details: { recipientId: string } } }>().error.details.recipientId).toBe(w.ids.b);
      expect(await nudgeRows(sql)).toEqual([]);
      expect(await sql`select 1 from platform.outbox where name = 'comms.NudgeSent.v1'`).toHaveLength(0);
      await sleep(100);
      expect(c.frames.some((f) => f.t === "nudge")).toBe(false);
      expect(await pushes(w)).toEqual([]);

      // Without the limited recipient both rows are written, one per recipient.
      const ok = await send(w, w.a, { recipientIds: [w.ids.c, w.ids.v] });
      expect(ok.statusCode).toBe(201);
      expect(
        ok
          .json<Sent>()
          .items.map((i) => i.recipientId)
          .sort(),
      ).toEqual([w.ids.c, w.ids.v].sort());
      expect(await nudgeRows(sql)).toHaveLength(2);
      await done(w);
    });
  });

  it("cannot buzz yourself", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const res = await send(w, w.a, { recipientIds: [w.ids.b, w.ids.a] });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("invalid_request");
      expect(await nudgeRows(sql)).toEqual([]);
      await done(w);
    });
  });

  it("viewer can send", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const res = await send(w, w.v, { recipientIds: [w.ids.a] });
      expect(res.statusCode).toBe(201);
      expect(res.json<Sent>().items).toHaveLength(1);
      await done(w);
    });
  });

  it("unknown phrase 400", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const res = await send(w, w.a, { recipientIds: [w.ids.b], phraseId: "no_such_phrase" });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("invalid_request");
      await sql`update comms.nudge_phrases set active = false where id = 'call_me'`;
      expect((await send(w, w.a, { recipientIds: [w.ids.b], phraseId: "call_me" })).statusCode).toBe(400);
      expect(await nudgeRows(sql)).toEqual([]);
      await done(w);
    });
  });

  it("phrase localised to recipient", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await named(w.t, w.c, "Rina", "en");
      await device(w, w.v, "tok-v");
      await w.t.app.inject({
        method: "PATCH",
        url: "/v1/me",
        headers: w.t.as(w.v),
        payload: { locale: "en" },
      });
      const b = await connect(w, w.b);
      const c = await connect(w, w.c);
      const res = await send(w, w.a, { recipientIds: [w.ids.b, w.ids.c, w.ids.v], phraseId: "take_medicine" });
      expect(res.statusCode).toBe(201);
      expect((await b.waitFor("nudge")).phrase).toBe("ওষুধ খান");
      expect((await c.waitFor("nudge")).phrase).toBe("Take your medicine");
      // Offline English recipient: push data and inbox item in English.
      const sink = await pushes(w);
      expect(sink.map((p) => [p.token, p.data.phrase])).toEqual([["tok-v", "Take your medicine"]]);
      await done(w);
    });
  });

  it("suspended family 423", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      await sql`update families.families set status = 'suspended', suspended_at = now() where id = ${w.familyId}`;
      const res = await send(w, w.a, { recipientIds: [w.ids.b] });
      expect(res.statusCode).toBe(423);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("family_suspended");
      expect(await nudgeRows(sql)).toEqual([]);
      await done(w);
    });
  });

  it("non-member sender and non-member recipient get 404; bad bodies 400; anonymous 401", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const outsider = await w.t.login("01755555555");
      expect((await send(w, outsider, { recipientIds: [w.ids.b] })).statusCode).toBe(404);
      const stranger = await send(w, w.a, { recipientIds: [w.ids.b, userIdOf(outsider)] });
      expect(stranger.statusCode).toBe(404);
      expect(stranger.json<{ error: { code: string } }>().error.code).toBe("not_found");
      expect((await send(w, w.a, { recipientIds: [] })).statusCode).toBe(400);
      const seven = Array.from({ length: 7 }, () => randomUUID());
      expect((await send(w, w.a, { recipientIds: seven })).statusCode).toBe(400);
      expect((await send(w, w.a, { recipientIds: [w.ids.b], intensity: "loud" })).statusCode).toBe(400);
      expect((await send(w, w.a, { recipientIds: [w.ids.b], source: "robot" })).statusCode).toBe(400);
      const anon = await w.t.app.inject({
        method: "POST",
        url: `/v1/families/${w.familyId}/nudges`,
        payload: { recipientIds: [] },
      });
      expect(anon.statusCode).toBe(401);
      expect(await nudgeRows(sql)).toEqual([]);
      await done(w);
    });
  });

  it("intensity defaults to medium", async () => {
    await withTestDb(async ({ db, sql }) => {
      const w = await world(db, sql);
      const res = await w.t.app.inject({
        method: "POST",
        url: `/v1/families/${w.familyId}/nudges`,
        headers: w.t.as(w.a),
        payload: { recipientIds: [w.ids.b], phraseId: "come_home" },
      });
      expect(res.statusCode).toBe(201);
      expect((await nudgeRows(sql))[0]).toMatchObject({ intensity: "medium" });
      await done(w);
    });
  });
});
