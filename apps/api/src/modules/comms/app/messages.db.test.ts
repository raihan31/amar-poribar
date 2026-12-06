import { randomUUID } from "node:crypto";
import type { Message, MessagePage } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import type { Frame } from "../../../platform/realtime/protocol.js";
import { deliverMessage } from "./messages.js";

async function createFamily(t: TestApp, who: Tokens) {
  const response = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(who),
    payload: { name: "রহিম পরিবার" },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function addMember(t: TestApp, owner: Tokens, member: Tokens, familyId: string, role = "member") {
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  expect(invite.statusCode).toBe(201);
  const token = invite.json<{ token: string }>().token;
  const accepted = await t.app.inject({
    method: "POST",
    url: `/v1/invites/${token}/accept`,
    headers: t.as(member),
  });
  expect(accepted.statusCode).toBe(200);
}

async function memberId(t: TestApp, who: Tokens) {
  const res = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(who) });
  return res.json<{ user: { id: string } }>().user.id;
}

async function send(t: TestApp, who: Tokens, url: string, body: string, id: string = randomUUID()) {
  return t.app.inject({ method: "POST", url, headers: t.as(who), payload: { body, id } });
}

type ChatFixture = TestDb & {
  t: TestApp;
  owner: Tokens;
  ownerId: string;
  familyId: string;
  conversationId: string;
  url: string;
};

async function withChat(test: (fixture: ChatFixture) => Promise<void>) {
  await withTestDb(async (fixture) => {
    const t = await buildTestApp(fixture);
    try {
      const owner = await t.login("01711111111");
      const ownerId = await memberId(t, owner);
      const familyId = await createFamily(t, owner);
      await t.drain();
      const [conversation] = await fixture.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      const conversationId = conversation!.id;
      await test({
        ...fixture,
        t,
        owner,
        ownerId,
        familyId,
        conversationId,
        url: `/v1/conversations/${conversationId}/messages`,
      });
    } finally {
      await t.close();
    }
  });
}

async function connect(address: string, who: Tokens, familyId: string) {
  const socket = new WebSocket(`${address.replace("http:", "ws:")}/v1/ws`);
  const frames: Frame[] = [];
  socket.on("message", (data) => frames.push(JSON.parse(String(data)) as Frame));
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const id = randomUUID();
    socket.send(
      JSON.stringify({
        t: "auth",
        id,
        ts: FIXED_NOW.toISOString(),
        token: who.accessToken,
        deviceId: randomUUID(),
        familyId,
      }),
    );
    await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ t: "ack", id })));
    return { socket, frames };
  } catch (err) {
    socket.terminate();
    throw err;
  }
}

describe("chat messages", () => {
  it("same client id twice gives one row and 200 second time, even when requests race", async () => {
    await withChat(async ({ t, owner, url, sql, conversationId }) => {
      const id = randomUUID();
      const results = await Promise.all([send(t, owner, url, "এক", id), send(t, owner, url, "এক", id)]);
      expect(results.map((response) => response.statusCode).sort()).toEqual([200, 201]);
      const stored = results[0]!.json<Message>();
      expect(results[1]!.json()).toEqual(stored);
      expect((await send(t, owner, url, "retry body does not replace it", id)).json()).toEqual(stored);
      expect(stored).toMatchObject({ clientId: id, body: "এক", conversationId });
      expect(stored.id[14]).toBe("7");
      expect(await sql`select id from comms.messages where conversation_id = ${conversationId}`).toEqual([
        { id: stored.id },
      ]);
      expect(await sql`select payload from platform.outbox where name = 'comms.MessageSent.v1'`).toEqual([
        { payload: expect.objectContaining({ messageId: stored.id, conversationId, preview: "এক" }) },
      ]);
    });
  });

  it("accepts exactly 2000 Unicode characters, rejects 2001, and trims the body", async () => {
    await withChat(async ({ t, owner, url }) => {
      const text = "😀".repeat(2_000);
      const accepted = await send(t, owner, url, `  ${text}\n`);
      expect(accepted.statusCode).toBe(201);
      expect(accepted.json<Message>().body).toBe(text);
      for (const invalid of [`${text}😀`, " \u2003\n", "a\0b"]) {
        const rejected = await send(t, owner, url, invalid);
        expect(rejected.statusCode).toBe(400);
        expect(rejected.json()).toMatchObject({ error: { code: "invalid_request" } });
      }
    });
  });

  it("paginates three stable pages and preserves tombstones and both client media shapes", async () => {
    await withChat(async ({ t, owner, ownerId, familyId, conversationId, url, sql }) => {
      const items: Message[] = [];
      for (let index = 0; index < 4; index++) {
        const res = await send(t, owner, url, `message ${index}`);
        expect(res.statusCode).toBe(201);
        items.push(res.json<Message>());
      }
      // Stored timestamps can differ from UUID order for historical imports.
      await sql`update comms.messages set created_at = '2026-01-01T00:00:00Z' where id = ${items[3]!.id}`;
      await sql`update comms.messages set deleted_at = now(), meta = '{"private":"removed"}' where id = ${items[1]!.id}`;
      const mediaId = randomUUID();
      const voiceId = randomUUID();
      await sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, duration_ms, owner_id, status, expires_at)
        values (${mediaId}, ${familyId}, 'voice', 'private-storage-key', 'audio/aac', 250, 1150, ${ownerId}, 'ready', now() + interval '1 day')`;
      await sql`insert into comms.messages (id, conversation_id, client_id, kind, sender_id, media_id, created_at)
        values (${voiceId}, ${conversationId}, ${randomUUID()}, 'voice', ${ownerId}, ${mediaId}, '2026-01-16T00:00:00Z')`;

      let cursor: string | null = "";
      const received: Message[] = [];
      for (let page = 0; page < 3; page++) {
        const res = await t.app.inject({ url: `${url}?limit=2&cursor=${cursor}`, headers: t.as(owner) });
        expect(res.statusCode).toBe(200);
        const result: MessagePage = res.json();
        received.push(...result.items);
        cursor = result.nextCursor;
        if (page < 2) expect(cursor).toBeTruthy();
      }
      expect(cursor).toBeNull();
      expect(received.map((m) => m.id)).toEqual([voiceId, items[2]!.id, items[1]!.id, items[0]!.id, items[3]!.id]);
      expect(received[0]).toMatchObject({
        kind: "voice",
        mediaId,
        durationMs: 1150,
        media: { id: mediaId, durationMs: 1150 },
      });
      expect(received[0]).not.toHaveProperty("storageKey");
      expect(received[2]).toMatchObject({ body: null, deletedAt: expect.any(String), meta: {} });
      expect((await t.app.inject({ url: `${url}?limit=51`, headers: t.as(owner) })).statusCode).toBe(400);
    });
  });

  it("delivers over sockets and fake push, respects family scope and push opt-out, and never writes an inbox item", async () => {
    await withChat(async ({ t, owner, ownerId, familyId, url, sql }) => {
      await sql`update families.families set member_limit = 4 where id = ${familyId}`;
      const online = await t.login("01722222222");
      const offline = await t.login("01733333333");
      const disabled = await t.login("01744444444");
      await addMember(t, owner, online, familyId, "viewer");
      await addMember(t, owner, offline, familyId);
      await addMember(t, owner, disabled, familyId);
      const otherFamily = await createFamily(t, online);
      await t.drain();
      for (const who of [offline, disabled]) {
        const deviceId = await memberId(t, who);
        const res = await t.app.inject({
          method: "PUT",
          url: `/v1/me/devices/${deviceId}`,
          headers: t.as(who),
          payload: { platform: "android", fcmToken: `test-${deviceId}`, appVersion: "1", locale: "bn" },
        });
        expect(res.statusCode).toBe(200);
      }
      const prefs = await t.app.inject({
        method: "PUT",
        url: "/v1/me/notification-preferences",
        headers: t.as(disabled),
        payload: { kinds: { message: false } },
      });
      expect(prefs.statusCode).toBe(200);
      const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
      const sockets: Awaited<ReturnType<typeof connect>>[] = [];
      try {
        const ownerSocket = await connect(address, owner, familyId);
        sockets.push(ownerSocket);
        const onlineSocket = await connect(address, online, familyId);
        sockets.push(onlineSocket);
        const otherSocket = await connect(address, online, otherFamily);
        sockets.push(otherSocket);
        await t.app.inject({ method: "DELETE", url: "/test/push-sink" });
        const text = "😀".repeat(90);
        const sent = await send(t, owner, url, text);
        expect(sent.statusCode).toBe(201);
        const message = sent.json<Message>();
        await vi.waitFor(() =>
          expect(onlineSocket.frames).toContainEqual(expect.objectContaining({ t: "msg", message })),
        );
        expect(otherSocket.frames.some((frame) => frame.t === "msg")).toBe(false);
        const offlineId = await memberId(t, offline);
        const pushSink = await t.app.inject({ url: "/test/push-sink" });
        expect(pushSink.statusCode).toBe(200);
        expect(pushSink.json()).toEqual([
          expect.objectContaining({
            token: `test-${offlineId}`,
            priority: "normal",
            androidChannelId: "chat",
            data: expect.objectContaining({
              kind: "message",
              messageId: message.id,
              conversationId: message.conversationId,
              preview: "😀".repeat(80),
            }),
          }),
        ]);
        expect(await sql`select id from notifications.inbox_items where kind = 'message'`).toEqual([]);
        expect(message.senderId).toBe(ownerId);
        const reply = await send(t, online, url, "viewer can chat");
        expect(reply.statusCode).toBe(201);
        await vi.waitFor(() =>
          expect(ownerSocket.frames).toContainEqual(
            expect.objectContaining({
              t: "msg",
              message: reply.json<Message>(),
            }),
          ),
        );
      } finally {
        for (const { socket } of sockets) socket.terminate();
      }
    });
  });

  it("removed members get 404 immediately and suspension blocks sends", async () => {
    await withChat(async ({ t, owner, familyId, url, sql }) => {
      const member = await t.login("01722222222");
      await addMember(t, owner, member, familyId);
      await t.drain();
      const memberUserId = await memberId(t, member);
      const removed = await t.app.inject({
        method: "DELETE",
        url: `/v1/families/${familyId}/members/${memberUserId}`,
        headers: t.as(owner),
      });
      expect(removed.statusCode).toBeLessThan(300);
      expect((await t.app.inject({ url, headers: t.as(member) })).statusCode).toBe(404);
      expect((await send(t, member, url, "removed")).statusCode).toBe(404);
      await sql`update families.families set status = 'suspended', suspended_at = now() where id = ${familyId}`;
      const denied = await send(t, owner, url, "suspended");
      expect(denied.statusCode).toBe(423);
      expect(denied.json()).toMatchObject({ error: { code: "family_suspended" } });
      expect((await t.app.inject({ url, headers: t.as(owner) })).statusCode).toBe(200);
    });
  });

  it("rate limits the 61st message in a minute and allows replay of a saved send", async () => {
    await withChat(async ({ t, owner, url }) => {
      const now = vi.spyOn(Date, "now").mockReturnValue(FIXED_NOW.getTime());
      try {
        const firstId = randomUUID();
        expect((await send(t, owner, url, "first", firstId)).statusCode).toBe(201);
        for (let index = 1; index < 60; index++) {
          expect((await send(t, owner, url, `message ${index}`)).statusCode).toBe(201);
        }
        const blocked = await send(t, owner, url, "too many");
        expect(blocked.statusCode).toBe(429);
        expect(blocked.json()).toMatchObject({ error: { code: "rate_limited", details: { retryAfterSeconds: 60 } } });
        expect(blocked.headers["retry-after"]).toBe("60");
        expect((await send(t, owner, url, "first", firstId)).statusCode).toBe(200);
      } finally {
        now.mockRestore();
      }
    });
  });

  it("fans out to 100 current recipients with p95 under one second", async () => {
    await withChat(async ({ db, sql, t, owner, url, familyId, conversationId }) => {
      const response = await send(t, owner, url, "fanout");
      expect(response.statusCode).toBe(201);
      const message = response.json<Message>();
      const recipients = Array.from({ length: 100 }, () => randomUUID());
      const rows = recipients.map((user_id) => ({ conversation_id: conversationId, user_id }));
      await sql`insert into comms.conversation_members ${sql(rows, "conversation_id", "user_id")}`;
      const sendToUser = vi.fn(async () => {});
      const notify = vi.fn(async () => {});
      const samples: number[] = [];
      for (let run = 0; run < 20; run++) {
        const start = performance.now();
        await deliverMessage(
          {
            db,
            hub: { isOnline: () => true, sendToUser },
            notify,
            families: { listMemberIds: async () => recipients, getUserLabels: async () => new Map() },
            onError: (err) => {
              throw err;
            },
          },
          { id: conversationId, familyId, kind: "group" },
          message,
          "fanout",
        );
        samples.push(performance.now() - start);
      }
      expect(sendToUser).toHaveBeenCalledTimes(2_000);
      expect(notify).not.toHaveBeenCalled();
      expect(samples.sort((a, b) => a - b)[18]).toBeLessThan(1_000);
    });
  });
});
