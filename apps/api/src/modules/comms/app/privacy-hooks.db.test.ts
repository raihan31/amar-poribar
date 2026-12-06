import { randomUUID } from "node:crypto";
import type { Message } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { addMember, memberId, send, withChat, type ChatFixture } from "../../../../tests/support/comms-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { createPrivacyHooks } from "../../../platform/privacy-hooks.js";
import { MemoryObjectStorage } from "../../../platform/storage/memory.js";
import { DELETE_MEDIA_JOB } from "./delete-message.js";
import { exportUserData } from "./privacy-hooks.js";

async function insertNudge(sql: ChatFixture["sql"], familyId: string, senderId: string, recipientId: string) {
  const id = randomUUID();
  await sql`insert into comms.nudges (id, family_id, sender_id, recipient_id, phrase_id, intensity)
    values (${id}, ${familyId}, ${senderId}, ${recipientId}, 'come_eat', 'soft')`;
  return id;
}

async function insertMedia(fixture: ChatFixture) {
  const id = randomUUID();
  const key = `test-voice/${id}`;
  await fixture.sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, duration_ms, owner_id, status, expires_at)
    values (${id}, ${fixture.familyId}, 'voice', ${key}, 'audio/aac', 2, 1234, ${fixture.ownerId}, 'ready', now() + interval '1 day')`;
  return { id, key };
}

async function direct(fixture: ChatFixture, peerId: string) {
  const id = randomUUID();
  const key = [fixture.ownerId, peerId].sort().join(":");
  await fixture.sql`insert into comms.conversations (id, family_id, kind, direct_key)
    values (${id}, ${fixture.familyId}, 'direct', ${key})`;
  await fixture.sql`insert into comms.conversation_members (conversation_id, user_id)
    values (${id}, ${fixture.ownerId}), (${id}, ${peerId})`;
  return id;
}

describe("communications privacy", () => {
  it("exports only the caller's sent messages and buzzes, including media metadata without the object key", async () => {
    const hooks = createPrivacyHooks();
    await withChat(
      async (fixture) => {
        const { t, db, sql, owner, ownerId, familyId, conversationId, url } = fixture;
        const member = await t.login("01811111002");
        const otherId = await memberId(t, member);
        await addMember(t, owner, member, familyId);
        await t.drain();
        expect((await send(t, owner, url, "Own content")).statusCode).toBe(201);
        expect((await send(t, member, url, "Someone else's content")).statusCode).toBe(201);
        const sentNudge = await insertNudge(sql, familyId, ownerId, otherId);
        const receivedNudge = await insertNudge(sql, familyId, otherId, ownerId);
        const attachment = await insertMedia(fixture);
        await sql`insert into comms.messages (id, client_id, conversation_id, sender_id, kind, media_id)
        values (${randomUUID()}, ${randomUUID()}, ${conversationId}, ${ownerId}, 'voice', ${attachment.id})`;

        const result = await exportUserData(db, ownerId);
        expect(result.messages).toEqual([
          { conversationId, createdAt: FIXED_NOW.toISOString(), kind: "text", body: "Own content" },
          {
            conversationId,
            createdAt: expect.any(String),
            kind: "voice",
            body: null,
            mediaId: attachment.id,
            durationMs: 1234,
          },
        ]);
        expect(result.nudges.map((nudge) => nudge.id)).toEqual([sentNudge]);
        const hook = hooks.exportHooks().find((hook) => hook.module === "comms")!;
        const section = await hook.fn(ownerId);
        expect(section.files).toHaveLength(1);
        expect(section.files[0]?.path).toBe("comms/chat.json");
        const archive = String(section.files[0]?.body);
        expect(JSON.parse(archive)).toEqual(result);
        expect(archive).not.toContain("Someone else's content");
        expect(archive).not.toContain(attachment.key);
        expect(archive).not.toContain(receivedNudge);
      },
      { privacyHooks: hooks },
    );
  });

  it("handles identity erasure and erases both buzz directions and media while preserving other members' content", async () => {
    const hooks = createPrivacyHooks();
    const storage = new MemoryObjectStorage();
    await withChat(
      async (fixture) => {
        const { t, db, sql, owner, ownerId, familyId, conversationId, url } = fixture;
        const member = await t.login("01811111003");
        const peerId = await memberId(t, member);
        await addMember(t, owner, member, familyId);
        await t.drain();
        const ownMessage = (await send(t, owner, url, "Will be redacted")).json<Message>();
        const peerMessage = (await send(t, member, url, "Keep this content")).json<Message>();
        const thirdId = randomUUID();
        const keptNudge = await insertNudge(sql, familyId, peerId, thirdId);
        await insertNudge(sql, familyId, ownerId, peerId);
        await insertNudge(sql, familyId, peerId, ownerId);
        const attachment = await insertMedia(fixture);
        await storage.putObject(attachment.key, new Uint8Array([1, 2]), "audio/aac");
        await sql`insert into comms.messages (id, client_id, conversation_id, sender_id, kind, media_id)
        values (${randomUUID()}, ${randomUUID()}, ${conversationId}, ${ownerId}, 'voice', ${attachment.id})`;
        await sql`insert into comms.presence_seen (user_id, last_seen_at) values (${ownerId}, now()) on conflict do nothing`;
        const emptyDirect = await direct(fixture, thirdId);
        const retainedDirect = await direct(fixture, peerId);
        await sql`insert into comms.messages (id, client_id, conversation_id, sender_id, kind, body)
        values (${randomUUID()}, ${randomUUID()}, ${emptyDirect}, ${ownerId}, 'text', 'Only erased author'),
               (${randomUUID()}, ${randomUUID()}, ${retainedDirect}, ${peerId}, 'text', 'Shared history')`;
        await sql`insert into comms.message_delivery (user_id, message_id, delivered_at) values (${ownerId}, ${peerMessage.id}, now())`;

        const jobs = vi.spyOn(t.jobs, "send");
        const bus = new EventBus();
        await db.transaction(async (tx) => {
          await bus.publish(tx, "identity.UserErased.v1", { userId: ownerId, erasedAt: FIXED_NOW.toISOString() });
        });
        await t.drain();
        await t.drain();
        expect(jobs).toHaveBeenCalledWith(
          DELETE_MEDIA_JOB,
          { mediaId: attachment.id, familyId },
          { singletonKey: attachment.id },
        );
        expect(await storage.head(attachment.key)).toBeNull();
        expect(
          await sql`select sender_id, body, meta, deleted_at is not null as deleted
        from comms.messages where id = ${ownMessage.id}`,
        ).toEqual([
          {
            sender_id: ownerId,
            body: null,
            meta: { sender_erased: true },
            deleted: true,
          },
        ]);
        expect(await sql`select body, deleted_at from comms.messages where id = ${peerMessage.id}`).toEqual([
          { body: "Keep this content", deleted_at: null },
        ]);
        expect(await sql`select id from comms.nudges`).toEqual([{ id: keptNudge }]);
        expect(await sql`select id from comms.conversations where id = ${emptyDirect}`).toEqual([]);
        expect(
          await sql`select id from comms.conversations where id in (${retainedDirect}, ${conversationId})`,
        ).toHaveLength(2);
        expect(
          await sql`select user_id from comms.conversation_members where user_id = ${ownerId} or conversation_id = ${emptyDirect}`,
        ).toEqual([]);
        expect(await sql`select user_id from comms.presence_seen where user_id = ${ownerId}`).toEqual([]);
        expect(await sql`select user_id from comms.message_delivery where user_id = ${ownerId}`).toEqual([]);

        const erase = hooks.eraseHooks().find((hook) => hook.module === "comms")!;
        expect(await erase.fn(ownerId, { now: FIXED_NOW, requestId: randomUUID() })).toMatchObject({
          anonymised: { messages: 0 },
          deleted: { conversations: 0, nudges: 0 },
        });
      },
      { privacyHooks: hooks, storage },
    );
  });
});
