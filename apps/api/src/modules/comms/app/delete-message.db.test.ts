import { randomUUID } from "node:crypto";
import type { Message, MessagePage } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { addMember, connect, send, withChat } from "../../../../tests/support/comms-test.js";
import { MemoryObjectStorage } from "../../../platform/storage/memory.js";
import { DELETE_MEDIA_JOB } from "./delete-message.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

describe("chat message deletion", () => {
  it("lets the sender delete within 24 hours and broadcasts one tombstone for a retry", async () => {
    await withChat(async ({ t, sql, owner, familyId, conversationId, url }) => {
      const message = (await send(t, owner, url, "Delete this body")).json<Message>();
      await sql`update comms.messages set created_at = ${new Date(FIXED_NOW.getTime() - DAY_MS).toISOString()}
        where id = ${message.id}`;
      const address = await t.app.listen({ port: 0 });
      const author = await connect(address, owner, familyId);
      try {
        const remove = () =>
          t.app.inject({ method: "DELETE", url: `/v1/messages/${message.id}`, headers: t.as(owner) });
        expect((await remove()).statusCode).toBe(204);
        expect((await remove()).statusCode).toBe(204);
        await vi.waitFor(() =>
          expect(author.frames).toContainEqual(
            expect.objectContaining({
              t: "msg.deleted",
              conversationId,
              messageId: message.id,
            }),
          ),
        );
        expect(author.frames.filter((frame) => frame.t === "msg.deleted")).toHaveLength(1);
        const list = await t.app.inject({ url, headers: t.as(owner) });
        expect(list.json<MessagePage>().items[0]).toMatchObject({
          id: message.id,
          body: null,
          mediaId: null,
          deletedAt: FIXED_NOW.toISOString(),
        });
        expect(await sql`select body from comms.messages where id = ${message.id}`).toEqual([{ body: null }]);
      } finally {
        author.socket.terminate();
      }
    });
  });

  it("answers 409 after the 24-hour window (injected clock)", async () => {
    await withChat(async ({ t, sql, owner, url }) => {
      const message = (await send(t, owner, url, "Keep this body")).json<Message>();
      await sql`update comms.messages set created_at = ${new Date(FIXED_NOW.getTime() - DAY_MS - 1).toISOString()}
        where id = ${message.id}`;
      const denied = await t.app.inject({ method: "DELETE", url: `/v1/messages/${message.id}`, headers: t.as(owner) });
      expect(denied.statusCode).toBe(409);
      expect(denied.json()).toMatchObject({ error: { code: "delete_window_closed" } });
      expect(await sql`select body from comms.messages where id = ${message.id}`).toEqual([{ body: message.body }]);
    });
  });

  it("returns forbidden even for a family admin deleting another member's message", async () => {
    await withChat(async ({ t, owner, familyId, url }) => {
      const admin = await t.login("01811111115");
      await addMember(t, owner, admin, familyId, "admin");
      await t.drain();
      const message = (await send(t, owner, url, "Sender only")).json<Message>();
      const denied = await t.app.inject({ method: "DELETE", url: `/v1/messages/${message.id}`, headers: t.as(admin) });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({ error: { code: "forbidden" } });
    });
  });

  it("enqueues media cleanup for a voice tombstone and removes the stored object", async () => {
    const storage = new MemoryObjectStorage();
    await withChat(
      async ({ t, sql, owner, ownerId, conversationId, familyId }) => {
        const mediaId = randomUUID();
        const messageId = randomUUID();
        const key = `voice/${mediaId}`;
        await storage.putObject(key, new Uint8Array([1, 2]), "audio/aac");
        await sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, owner_id, status, expires_at)
        values (${mediaId}, ${familyId}, 'voice', ${key}, 'audio/aac', 2, ${ownerId}, 'ready', now() + interval '1 day')`;
        await sql`insert into comms.messages (id, conversation_id, client_id, sender_id, kind, media_id, created_at)
        values (${messageId}, ${conversationId}, ${randomUUID()}, ${ownerId}, 'voice', ${mediaId}, ${FIXED_NOW.toISOString()})`;
        const jobs = vi.spyOn(t.jobs, "send");
        const removed = await t.app.inject({
          method: "DELETE",
          url: `/v1/messages/${messageId}`,
          headers: t.as(owner),
        });
        expect(removed.statusCode).toBe(204);
        await t.drain();
        expect(jobs).toHaveBeenCalledWith(DELETE_MEDIA_JOB, { familyId, mediaId }, { singletonKey: mediaId });
        expect(await storage.head(key)).toBeNull();
        expect(await sql`select status from comms.media where id = ${mediaId}`).toEqual([{ status: "deleted" }]);
      },
      { storage },
    );
  });
});
