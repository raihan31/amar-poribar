import { randomUUID } from "node:crypto";
import type { Conversation, ConversationList } from "@amar-poribar/shared";
import { drizzle } from "drizzle-orm/postgres-js";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";

type Fixture = TestDb & {
  app: TestApp;
  owner: Tokens;
  other: Tokens;
  ownerId: string;
  otherId: string;
  familyId: string;
  groupId: string;
  url: string;
  statements: string[];
};

async function withFamily(test: (fixture: Fixture) => Promise<void>) {
  await withTestDb(async (fixture) => {
    const statements: string[] = [];
    const db = drizzle(fixture.sql, { logger: { logQuery: (query) => statements.push(query) } });
    const app = await buildTestApp({ ...fixture, db });
    try {
      const owner = await app.login("01711111111");
      const other = await app.login("01722222222");
      const [a, b] = await Promise.all(
        [owner, other].map((actor) => app.app.inject({ method: "GET", url: "/v1/me", headers: app.as(actor) })),
      );
      const ownerId = a!.json<{ user: { id: string } }>().user.id;
      const otherId = b!.json<{ user: { id: string } }>().user.id;
      const family = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      expect(family.statusCode).toBe(201);
      const familyId = family.json<{ id: string }>().id;
      const invite = await app.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: app.as(owner),
        payload: { role: "member" },
      });
      expect(invite.statusCode).toBe(201);
      const joined = await app.app.inject({
        method: "POST",
        url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
        headers: app.as(other),
      });
      expect(joined.statusCode).toBe(200);
      await app.drain();
      const [group] = await fixture.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      const groupId = group!.id;
      await fixture.sql`delete from comms.messages where conversation_id = ${groupId}`;
      await test({
        ...fixture,
        db,
        app,
        owner,
        other,
        ownerId,
        otherId,
        familyId,
        groupId,
        statements,
        url: `/v1/families/${familyId}/conversations`,
      });
    } finally {
      await app.close();
    }
  });
}

async function getList(f: Fixture) {
  const res = await f.app.app.inject({ method: "GET", url: f.url, headers: f.app.as(f.owner) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ConversationList>();
}

async function open(f: Fixture, actor: Tokens, withUserId: string) {
  return f.app.app.inject({
    method: "POST",
    url: f.url,
    headers: f.app.as(actor),
    payload: { withUserId },
  });
}

async function insertMessage(
  f: Fixture,
  options: {
    sequence: number;
    conversationId?: string;
    senderId?: string | null;
    kind?: "text" | "voice" | "video" | "system";
    body?: string;
    meta?: Record<string, string>;
    deleted?: boolean;
  },
) {
  const id = `00000000-0000-7000-8000-${options.sequence.toString(16).padStart(12, "0")}`;
  const createdAt = new Date(Date.UTC(2026, 11, 6, 0, 0, options.sequence)).toISOString();
  const senderId = options.senderId === undefined ? f.otherId : options.senderId;
  await f.sql`
    insert into comms.messages (id, conversation_id, client_id, sender_id, kind, body, meta, created_at, deleted_at)
    values (
      ${id}, ${options.conversationId ?? f.groupId}, ${randomUUID()}, ${senderId}, ${options.kind ?? "text"},
      ${options.deleted ? null : (options.body ?? "পরিবারের খবর")},
      ${JSON.stringify(options.meta ?? {})}::jsonb, ${createdAt},
      ${options.deleted ? createdAt : null}
    )
  `;
  return { id, createdAt };
}

describe("T-COMM-04 conversations", () => {
  it("orders by last message and returns the preview and badge in one response", async () => {
    await withFamily(async (f) => {
      const res = await open(f, f.owner, f.otherId);
      expect(res.statusCode, res.body).toBe(200);
      const direct = res.json<Conversation>();
      const text = "ব".repeat(79) + "🌱" + "শেষ";
      const older = await insertMessage(f, { sequence: 1, body: text });
      const newer = await insertMessage(f, { sequence: 2, conversationId: direct.id, kind: "voice" });

      const list = await getList(f);
      expect(list.totalUnread).toBe(2);
      expect(list.items.map((c) => c.id)).toEqual([direct.id, f.groupId]);
      expect(list.items[0]?.last).toEqual({
        ...newer,
        kind: "voice",
        preview: "ভয়েস মেসেজ",
        senderId: f.otherId,
      });
      expect(list.items[1]?.last).toEqual({
        ...older,
        kind: "text",
        preview: "ব".repeat(79) + "🌱",
        senderId: f.otherId,
      });
      expect(list.items[1]?.title).toBe("সবাই");

      await insertMessage(f, { sequence: 3, kind: "video" });
      expect((await getList(f)).items[0]?.last?.preview).toBe("ভিডিও মেসেজ");
      await insertMessage(f, { sequence: 4, kind: "system", senderId: null, meta: { text: "নতুন হিসাব" } });
      expect((await getList(f)).items[0]?.last).toMatchObject({
        kind: "system",
        preview: "নতুন হিসাব",
        senderId: null,
      });
    });
  });

  it("excludes own and deleted messages from unread and never shows a deleted body", async () => {
    await withFamily(async (f) => {
      await insertMessage(f, { sequence: 1 });
      await insertMessage(f, { sequence: 2, senderId: f.ownerId });
      await insertMessage(f, { sequence: 3, deleted: true });
      const list = await getList(f);
      expect(list.totalUnread).toBe(1);
      expect(list.items[0]).toMatchObject({ unread: 1, last: { preview: "মুছে ফেলা হয়েছে" } });
    });
  });

  it("clears unread at the caller's last read message", async () => {
    await withFamily(async (f) => {
      await insertMessage(f, { sequence: 1 });
      const newest = await insertMessage(f, { sequence: 2 });
      expect((await getList(f)).totalUnread).toBe(2);
      await f.sql`
        update comms.conversation_members set last_read_message_id = ${newest.id}
        where conversation_id = ${f.groupId} and user_id = ${f.ownerId}
      `;
      expect((await getList(f)).totalUnread).toBe(0);
      await insertMessage(f, { sequence: 3 });
      expect((await getList(f)).totalUnread).toBe(1);
    });
  });

  it("opens one direct conversation in either order, with masked member labels", async () => {
    await withFamily(async (f) => {
      await f.sql`update identity.users set name = 'রহিম' where id = ${f.ownerId}`;
      const [first, reverse] = await Promise.all([open(f, f.owner, f.otherId), open(f, f.other, f.ownerId)]);
      expect(first.statusCode, first.body).toBe(200);
      expect(reverse.statusCode, reverse.body).toBe(200);
      const direct = first.json<Conversation>();
      expect(reverse.json<Conversation>()).toMatchObject({ id: direct.id, title: "রহিম" });
      expect(direct).toMatchObject({ familyId: f.familyId, kind: "direct", unread: 0, last: null });
      expect(direct.members).toEqual(expect.arrayContaining([{ userId: f.ownerId, displayName: "রহিম" }]));
      const members = await f.app.app.inject({
        method: "GET",
        url: `/v1/families/${f.familyId}/members`,
        headers: f.app.as(f.owner),
      });
      const other = members.json<{ userId: string; displayName: string }[]>().find((m) => m.userId === f.otherId);
      expect(other?.displayName).toBeTruthy();
      expect(direct.title).toBe(other?.displayName);
      expect(direct.title).not.toContain("1722222222");
      expect((await getList(f)).items.map((c) => c.id)).toContain(direct.id);
    });
  });

  it("requires family membership and rejects a self chat", async () => {
    await withFamily(async (f) => {
      const outsider = await f.app.login("01733333333");
      const profile = await f.app.app.inject({ method: "GET", url: "/v1/me", headers: f.app.as(outsider) });
      const outsiderId = profile.json<{ user: { id: string } }>().user.id;
      const list = await f.app.app.inject({ method: "GET", url: f.url, headers: f.app.as(outsider) });
      expect(list.statusCode).toBe(404);
      expect((await open(f, outsider, f.ownerId)).statusCode).toBe(404);
      for (const [id, status] of [
        [outsiderId, 404],
        [f.ownerId, 400],
      ] as const) {
        const res = await open(f, f.owner, id);
        expect(res.statusCode, res.body).toBe(status);
        expect(res.json()).toMatchObject({ error: { code: "invalid_request" } });
      }
    });
  });

  it("lists 20 conversations with the same three SQL statements", async () => {
    await withFamily(async (f) => {
      f.statements.length = 0;
      expect((await getList(f)).items).toHaveLength(1);
      const count = f.statements.length;
      expect(count).toBeLessThanOrEqual(3);

      for (let n = 1; n < 20; n++) {
        const other = randomUUID();
        const id = randomUUID();
        const pair = [f.ownerId, other].sort().join(":");
        const phone = `+880178888${String(n).padStart(4, "0")}`;
        await f.sql`insert into identity.users (id, phone) values (${other}, ${phone})`;
        await f.sql`insert into families.family_members (family_id, user_id, role) values (${f.familyId}, ${other}, 'member')`;
        await f.sql`
          insert into comms.conversations (id, family_id, kind, direct_key) values (${id}, ${f.familyId}, 'direct', ${pair})
        `;
        await f.sql`
          insert into comms.conversation_members (conversation_id, user_id) values (${id}, ${f.ownerId}), (${id}, ${other})
        `;
      }
      f.statements.length = 0;
      const list = await getList(f);
      expect(list.items).toHaveLength(20);
      expect(f.statements).toHaveLength(count);
    });
  });
});
