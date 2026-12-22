import { randomUUID } from "node:crypto";
import type { MessagePage } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import type { Frame } from "../../../platform/realtime/protocol.js";

type Fixture = TestDb & {
  t: TestApp;
  owner: Tokens;
  ownerId: string;
  familyId: string;
  conversationId: string;
};

async function withFamily(test: (f: Fixture) => Promise<void>) {
  await withTestDb(async (db) => {
    const t = await buildTestApp(db);
    try {
      const owner = await t.login("01711111111");
      const ownerId = await userId(t, owner);
      const family = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      expect(family.statusCode).toBe(201);
      const familyId = family.json<{ id: string }>().id;
      await drain(t);
      const [group] = await db.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      expect(group).toBeDefined();
      await test({ ...db, t, owner, ownerId, familyId, conversationId: group!.id });
    } finally {
      await t.close();
    }
  });
}

async function drain(t: TestApp) {
  for (;;) {
    const result = await t.drain();
    expect(result.failed).toBe(0);
    if (result.processed === 0) return;
  }
}

async function userId(t: TestApp, user: Tokens) {
  const response = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(user) });
  return response.json<{ user: { id: string } }>().user.id;
}

function transactionUrl(f: Fixture, id?: string) {
  return `/v1/families/${f.familyId}/transactions${id ? "/" + id : ""}`;
}

async function createExpense(f: Fixture, extra: Record<string, unknown> = {}) {
  const response = await f.t.app.inject({
    method: "POST",
    url: transactionUrl(f),
    headers: f.t.as(f.owner),
    payload: { type: "expense", amountPaisa: 12500, occurredAt: FIXED_NOW.toISOString(), ...extra },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function makePrivate(f: Fixture, id: string) {
  const response = await f.t.app.inject({
    method: "PATCH",
    url: transactionUrl(f, id),
    headers: f.t.as(f.owner),
    payload: { isPrivate: true },
  });
  expect(response.statusCode).toBe(200);
}

async function history(f: Fixture) {
  const response = await f.t.app.inject({
    method: "GET",
    url: `/v1/conversations/${f.conversationId}/messages`,
    headers: f.t.as(f.owner),
  });
  expect(response.statusCode).toBe(200);
  return response.json<MessagePage>().items;
}

describe("chat system cards (AC-19)", () => {
  it("stores a public expense as a system message with localized render parts", async () => {
    await withFamily(async (f) => {
      const response = await f.t.app.inject({
        method: "GET",
        url: `/v1/families/${f.familyId}/categories`,
        headers: f.t.as(f.owner),
      });
      const category = response.json<{ id: string; nameBn: string; nameEn: string }[]>()[0]!;
      const device = await f.t.app.inject({
        method: "PUT",
        url: `/v1/me/devices/${randomUUID()}`,
        headers: f.t.as(f.owner),
        payload: { platform: "android", fcmToken: "system-card-offline", appVersion: "1", locale: "en" },
      });
      expect(device.statusCode).toBe(200);
      await f.t.app.inject({ method: "DELETE", url: "/test/push-sink" });
      const id = await createExpense(f, { categoryId: category.id });
      await drain(f.t);

      const pushSink = await f.t.app.inject({ url: "/test/push-sink" });
      expect(pushSink.statusCode).toBe(200);
      expect(pushSink.json()).toEqual([]);
      expect(await history(f)).toEqual([
        expect.objectContaining({
          kind: "system",
          senderId: null,
          body: null,
          clientId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/),
          meta: {
            card: "expense",
            by: f.ownerId,
            amountPaisa: 12500,
            transactionId: id,
            category: category.nameBn,
            categoryEn: category.nameEn,
            dedupe: "txn:" + id,
          },
        }),
      ]);
    });
  });

  it("omits private expenses and income", async () => {
    await withFamily(async (f) => {
      await createExpense(f, { isPrivate: true });
      await createExpense(f, { type: "income" });
      await drain(f.t);
      expect(await history(f)).toEqual([]);
    });
  });

  it("tombstones a public card before the privacy update returns, and no content remains on the wire", async () => {
    await withFamily(async (f) => {
      const id = await createExpense(f);
      await drain(f.t);
      const [before] = await history(f);
      expect(before?.meta.card).toBe("expense");
      await makePrivate(f, id);
      expect(await history(f)).toEqual([
        expect.objectContaining({
          id: before?.id,
          meta: {},
          body: null,
          deletedAt: expect.any(String),
        }),
      ]);
    });
  });

  it("does not create a stale public card after its expense has become private", async () => {
    await withFamily(async (f) => {
      const id = await createExpense(f);
      await makePrivate(f, id);
      await drain(f.t);
      expect(await history(f)).toEqual([]);
    });
  });

  it("deduplicates the same transaction delivered twice", async () => {
    await withFamily(async (f) => {
      await createExpense(f);
      await drain(f.t);
      await f.sql`
        insert into platform.outbox (id, name, payload, family_id)
          select ${randomUUID()}, name, payload, family_id
          from platform.outbox where name = 'ledger.TransactionCreated.v1'
      `;
      await drain(f.t);
      expect(await history(f)).toHaveLength(1);
      expect(await f.sql`select 1 from platform.outbox where name = 'comms.MessageSent.v1'`).toHaveLength(1);
    });
  });

  it("adds the original buzz and one reply, with real recipient and sender ids", async () => {
    await withFamily(async (f) => {
      const recipient = await f.t.login("01811111111");
      const recipientId = await userId(f.t, recipient);
      const invite = await f.t.app.inject({
        method: "POST",
        url: `/v1/families/${f.familyId}/invites`,
        headers: f.t.as(f.owner),
        payload: { role: "member" },
      });
      const accept = await f.t.app.inject({
        method: "POST",
        url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
        headers: f.t.as(recipient),
      });
      expect(accept.statusCode).toBe(200);

      const send = await f.t.app.inject({
        method: "POST",
        url: `/v1/families/${f.familyId}/nudges`,
        headers: f.t.as(f.owner),
        payload: { phraseId: "come_eat", recipientIds: [recipientId] },
      });
      expect(send.statusCode).toBe(201);
      const nudgeId = send.json<{ items: [{ nudgeId: string }] }>().items[0].nudgeId;
      for (const action of ["seen", "reply"]) {
        const response = await f.t.app.inject({
          method: "POST",
          url: `/v1/nudges/${nudgeId}/${action}`,
          headers: f.t.as(recipient),
          ...(action === "reply" ? { payload: { reply: "coming" } } : {}),
        });
        expect(response.statusCode).toBe(200);
      }
      await drain(f.t);
      expect((await history(f)).map((m) => m.meta)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            card: "nudge",
            from: f.ownerId,
            to: recipientId,
            phraseId: "come_eat",
            dedupe: "nudge:" + nudgeId,
          }),
          expect.objectContaining({
            card: "nudge_reply",
            from: recipientId,
            to: f.ownerId,
            reply: "coming",
            dedupe: "nudge-reply:" + nudgeId,
          }),
          expect.objectContaining({ card: "member_joined", userId: recipientId }),
        ]),
      );
    });
  });

  it("adds a call outcome with the session initiator", async () => {
    await withFamily(async (f) => {
      const callId = randomUUID();
      await f.sql`
        insert into comms.call_sessions (id, family_id, initiator_id, outcome, ended_at)
          values (${callId}, ${f.familyId}, ${f.ownerId}, 'completed', now())
      `;
      const bus = new EventBus();
      await f.db.transaction((tx) =>
        bus.publish(
          tx,
          "comms.CallEnded.v1",
          {
            familyId: f.familyId,
            callId,
            durationSec: 72,
            outcome: "completed",
          },
          { familyId: f.familyId },
        ),
      );
      await drain(f.t);
      expect((await history(f)).map((m) => m.meta)).toEqual([
        {
          card: "call",
          callId,
          initiatorId: f.ownerId,
          durationSec: 72,
          outcome: "completed",
          dedupe: "call:" + callId,
        },
      ]);
    });
  });

  it("sends the card and its privacy tombstone over the family socket", async () => {
    await withFamily(async (f) => {
      const url = await f.t.app.listen({ port: 0, host: "127.0.0.1" });
      const socket = new WebSocket(url.replace("http:", "ws:") + "/v1/ws");
      const frames: Frame[] = [];
      socket.on("message", (data) => frames.push(JSON.parse((data as Buffer).toString()) as Frame));
      try {
        await new Promise<void>((resolve, reject) => {
          socket.once("open", resolve);
          socket.once("error", reject);
        });
        const auth = randomUUID();
        socket.send(
          JSON.stringify({
            t: "auth",
            id: auth,
            ts: FIXED_NOW.toISOString(),
            token: f.owner.accessToken,
            deviceId: randomUUID(),
            familyId: f.familyId,
          }),
        );
        await vi.waitFor(() => expect(frames).toContainEqual(expect.objectContaining({ t: "ack", id: auth })));
        const id = await createExpense(f);
        await drain(f.t);
        const [card] = await history(f);
        await vi.waitFor(() =>
          expect(frames).toContainEqual(
            expect.objectContaining({
              t: "msg",
              message: expect.objectContaining({ id: card?.id, kind: "system" }),
            }),
          ),
        );
        await makePrivate(f, id);
        await drain(f.t);
        await vi.waitFor(() =>
          expect(frames).toContainEqual(
            expect.objectContaining({
              t: "msg.deleted",
              messageId: card?.id,
              conversationId: f.conversationId,
            }),
          ),
        );
      } finally {
        socket.terminate();
      }
    });
  });
});
