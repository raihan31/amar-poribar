import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { withChat, type ChatFixture } from "../../../../tests/support/comms-test.js";
import { MemoryObjectStorage } from "../../../platform/storage/memory.js";
import { deleteMessageMedia } from "./delete-message.js";
import { listMediaAlarms, runMediaOrphans, runMediaRetention } from "./media-retention.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

async function seedMedia(
  f: ChatFixture,
  storage: MemoryObjectStorage,
  o: { status: string; expiresAt: Date; createdAt?: Date; bytes?: number; withMessage?: boolean },
) {
  const id = randomUUID();
  const key = `comms/${f.familyId}/${id}`;
  storage.objects.set(key, { bytes: new Uint8Array(4), contentType: "audio/aac" });
  await f.sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, owner_id, status, created_at, expires_at)
    values (${id}, ${f.familyId}, 'voice', ${key}, 'audio/aac', ${o.bytes ?? 100}, ${f.ownerId}, ${o.status},
      ${(o.createdAt ?? FIXED_NOW).toISOString()}, ${o.expiresAt.toISOString()})`;
  let messageId: string | undefined;
  if (o.withMessage) {
    messageId = randomUUID();
    await f.sql`insert into comms.messages (id, client_id, conversation_id, sender_id, kind, body, media_id)
      values (${messageId}, ${randomUUID()}, ${f.conversationId}, ${f.ownerId}, 'voice', null, ${id})`;
  }
  return { id, key, messageId };
}

describe("media retention", () => {
  it("ready media deleted after 180 days", async () => {
    await withChat(async (f) => {
      const storage = new MemoryObjectStorage();
      const expiresAt = new Date(FIXED_NOW.getTime() + 180 * DAY_MS);
      const m = await seedMedia(f, storage, { status: "ready", expiresAt });
      const deps = { db: f.db, storage, clock: () => FIXED_NOW };
      expect(await runMediaRetention(deps)).toBe(0);
      expect(storage.objects.has(m.key)).toBe(true);
      const later = { ...deps, clock: () => new Date(expiresAt.getTime() + 1_000) };
      expect(await runMediaRetention(later)).toBe(1);
      expect(storage.objects.has(m.key)).toBe(false);
      expect(await f.sql`select status from comms.media where id = ${m.id}`).toEqual([{ status: "deleted" }]);
    });
  });

  it("message becomes tombstone", async () => {
    await withChat(async (f) => {
      const storage = new MemoryObjectStorage();
      const m = await seedMedia(f, storage, {
        status: "ready",
        expiresAt: new Date(FIXED_NOW.getTime() - 1_000),
        withMessage: true,
      });
      await runMediaRetention({ db: f.db, storage, clock: () => FIXED_NOW });
      const [row] = await f.sql<{ body: string | null; deleted_at: string | Date | null }[]>`
        select body, deleted_at from comms.messages where id = ${m.messageId!}`;
      expect(row!.body).toBeNull();
      expect(new Date(row!.deleted_at!).toISOString()).toBe(FIXED_NOW.toISOString());
    });
  });

  it("pending older than 1h removed", async () => {
    await withChat(async (f) => {
      const storage = new MemoryObjectStorage();
      const far = new Date(FIXED_NOW.getTime() + 10 * DAY_MS);
      const old = await seedMedia(f, storage, {
        status: "pending",
        expiresAt: far,
        createdAt: new Date(FIXED_NOW.getTime() - 61 * 60_000),
      });
      const fresh = await seedMedia(f, storage, {
        status: "pending",
        expiresAt: far,
        createdAt: new Date(FIXED_NOW.getTime() - 30 * 60_000),
      });
      expect(await runMediaOrphans({ db: f.db, storage, clock: () => FIXED_NOW })).toBe(1);
      expect(storage.objects.has(old.key)).toBe(false);
      expect(storage.objects.has(fresh.key)).toBe(true);
      const rows = await f.sql`select id, status from comms.media where id in (${old.id}, ${fresh.id})`;
      expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
        [old.id]: "deleted",
        [fresh.id]: "pending",
      });
    });
  });

  it("delete-media idempotent", async () => {
    await withChat(async (f) => {
      const storage = new MemoryObjectStorage();
      const m = await seedMedia(f, storage, { status: "ready", expiresAt: new Date(FIXED_NOW.getTime() + DAY_MS) });
      await deleteMessageMedia(f.db, storage, f.familyId, m.id);
      await deleteMessageMedia(f.db, storage, f.familyId, m.id);
      expect(storage.objects.has(m.key)).toBe(false);
      expect(await f.sql`select status from comms.media where id = ${m.id}`).toEqual([{ status: "deleted" }]);
    });
  });

  it("alarm flag when over threshold", async () => {
    await withChat(async (f) => {
      const storage = new MemoryObjectStorage();
      const far = new Date(FIXED_NOW.getTime() + DAY_MS);
      await seedMedia(f, storage, { status: "ready", expiresAt: far, bytes: 600 });
      await seedMedia(f, storage, { status: "pending", expiresAt: far, bytes: 9_000 });
      expect(await listMediaAlarms(f.db, 1_000)).toEqual([]);
      expect(await listMediaAlarms(f.db, 500)).toEqual([{ familyId: f.familyId, bytes: 600, thresholdBytes: 500 }]);
    });
  });
});
