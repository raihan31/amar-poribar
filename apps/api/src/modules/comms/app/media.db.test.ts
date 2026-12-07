import { randomUUID } from "node:crypto";
import type { MediaDownload } from "@amar-poribar/shared";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { S3ObjectStorage } from "../../../platform/storage/s3.js";

const config = {
  endpoint: process.env.STORAGE_TEST_ENDPOINT ?? `http://localhost:${process.env.MINIO_TEST_PORT ?? "9100"}`,
  bucket: process.env.STORAGE_TEST_BUCKET ?? "amar-test",
  accessKey: process.env.STORAGE_TEST_ACCESS_KEY ?? "amar",
  secretKey: process.env.STORAGE_TEST_SECRET_KEY ?? "amar-secret",
  region: "us-east-1",
};
const storage = new S3ObjectStorage(config);
const clip = new Uint8Array(200).fill(19);

type MediaFixture = TestDb & {
  t: TestApp;
  owner: Tokens;
  member: Tokens;
  memberId: string;
  familyId: string;
  mediaId: string;
  storageKey: string;
};

async function withMedia(test: (f: MediaFixture) => Promise<void>) {
  await withTestDb(async (db) => {
    const t = await buildTestApp({ ...db, storage });
    const mediaId = randomUUID();
    const clientId = randomUUID();
    const storageKey = `voice/test/${mediaId}.m4a`;
    try {
      const owner = await t.login("01712345678");
      const member = await t.login("01812345678");
      const who = await t.app.inject({ url: "/v1/me", headers: t.as(member) });
      const memberId = who.json<{ user: { id: string } }>().user.id;
      const ownerRes = await t.app.inject({ url: "/v1/me", headers: t.as(owner) });
      const ownerId = ownerRes.json<{ user: { id: string } }>().user.id;
      const family = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      expect(family.statusCode, family.body).toBe(201);
      const familyId = family.json<{ id: string }>().id;
      const invite = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: t.as(owner),
        payload: { role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const token = invite.json<{ token: string }>().token;
      const accepted = await t.app.inject({
        method: "POST",
        url: `/v1/invites/${token}/accept`,
        headers: t.as(member),
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
      await t.drain();
      const [group] = await db.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      const conversationId = group!.id;
      await storage.putObject(storageKey, clip, "audio/mp4");
      const expiresAt = new Date(FIXED_NOW.getTime() + 180 * 86_400_000).toISOString();
      await db.sql`
        insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, duration_ms, owner_id,
          conversation_id, client_id, status, expires_at)
        values (${mediaId}, ${familyId}, 'voice', ${storageKey}, 'audio/mp4', ${clip.length}, 1200, ${ownerId},
          ${conversationId}, ${clientId}, 'ready', ${expiresAt})
      `;
      await db.sql`
        insert into comms.messages (id, conversation_id, client_id, sender_id, kind, media_id)
        values (${randomUUID()}, ${conversationId}, ${clientId}, ${ownerId}, 'voice', ${mediaId})
      `;
      await test({ ...db, t, owner, member, memberId, familyId, mediaId, storageKey });
    } finally {
      await storage.delete(storageKey);
      await t.close();
    }
  });
}

function download(f: MediaFixture, who: Tokens = f.member, mediaId = f.mediaId) {
  return f.t.app.inject({ url: `/v1/media/${mediaId}`, headers: f.t.as(who) });
}

describe("T-COMM-14 signed media download", () => {
  beforeAll(async () => {
    const s3 = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
    try {
      await s3.send(new CreateBucketCommand({ Bucket: config.bucket }));
    } catch (error) {
      const { name } = error as { name?: string };
      if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") throw error;
    } finally {
      s3.destroy();
    }
  });

  it("returns a five-minute signed download and only the playback fields to a current member", async () => {
    await withMedia(async (f) => {
      const response = await download(f);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      const media = response.json<MediaDownload>();
      expect(Object.keys(media).sort()).toEqual(["bytes", "contentType", "durationMs", "expiresAt", "url"]);
      expect(media).toMatchObject({ bytes: 200, contentType: "audio/mp4", durationMs: 1200 });
      expect(new URL(media.url).searchParams.get("X-Amz-Expires")).toBe("300");
      expect(Date.parse(media.expiresAt) - FIXED_NOW.getTime()).toBe(300_000);
      const result = await fetch(media.url);
      expect(result.status).toBe(200);
      expect(new Uint8Array(await result.arrayBuffer())).toEqual(clip);
    });
  });

  it("returns 404 without signing for an outsider or a member who was just removed", async () => {
    await withMedia(async (f) => {
      const outsider = await f.t.login("01912345678");
      const sign = vi.spyOn(storage, "presignGet");
      try {
        expect((await download(f, outsider)).statusCode).toBe(404);
        const removed = await f.t.app.inject({
          method: "DELETE",
          url: `/v1/families/${f.familyId}/members/${f.memberId}`,
          headers: f.t.as(f.owner),
        });
        expect(removed.statusCode, removed.body).toBe(204);
        expect((await download(f)).statusCode).toBe(404);
        expect(sign).not.toHaveBeenCalled();
      } finally {
        sign.mockRestore();
      }
    });
  });

  it("caps the link at the retention deadline and supports older media without a binding", async () => {
    await withMedia(async (f) => {
      const expiresAt = new Date(FIXED_NOW.getTime() + 32_400).toISOString();
      await f.sql`
        update comms.media set expires_at = ${expiresAt}, conversation_id = null, client_id = null where id = ${f.mediaId}
      `;
      const response = await download(f);
      expect(response.statusCode, response.body).toBe(200);
      const media = response.json<MediaDownload>();
      expect(Date.parse(media.expiresAt) - FIXED_NOW.getTime()).toBe(32_000);
      expect(new URL(media.url).searchParams.get("X-Amz-Expires")).toBe("32");
    });
  });

  it("does not sign missing, pending, expired or tombstoned media", async () => {
    await withMedia(async (f) => {
      const sign = vi.spyOn(storage, "presignGet");
      try {
        expect((await download(f, f.member, randomUUID())).statusCode).toBe(404);
        await f.sql`update comms.media set status = 'pending' where id = ${f.mediaId}`;
        expect((await download(f)).statusCode).toBe(404);
        await f.sql`update comms.media set status = 'ready', expires_at = ${FIXED_NOW.toISOString()} where id = ${f.mediaId}`;
        expect((await download(f)).statusCode).toBe(404);
        const tomorrow = new Date(FIXED_NOW.getTime() + 86_400_000).toISOString();
        await f.sql`update comms.media set expires_at = ${tomorrow} where id = ${f.mediaId}`;
        await f.sql`update comms.messages set deleted_at = ${FIXED_NOW.toISOString()} where media_id = ${f.mediaId}`;
        expect((await download(f)).statusCode).toBe(404);
        expect(sign).not.toHaveBeenCalled();
      } finally {
        sign.mockRestore();
      }
    });
  });
});
