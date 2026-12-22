import { randomUUID } from "node:crypto";
import type { Message, VoiceNotePresign, VoiceNoteUpload } from "@amar-poribar/shared";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import type { LightMyRequestResponse } from "fastify";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { S3ObjectStorage } from "../../../platform/storage/s3.js";
import { POLICY_VERSION } from "../../identity/index.js";

const config = {
  endpoint: process.env.STORAGE_TEST_ENDPOINT ?? `http://localhost:${process.env.MINIO_TEST_PORT ?? "9100"}`,
  bucket: process.env.STORAGE_TEST_BUCKET ?? "amar-test",
  accessKey: process.env.STORAGE_TEST_ACCESS_KEY ?? "amar",
  secretKey: process.env.STORAGE_TEST_SECRET_KEY ?? "amar-secret",
  region: "us-east-1",
};
const storage = new S3ObjectStorage(config);

type Fixture = TestDb & {
  app: TestApp;
  owner: Tokens;
  familyId: string;
  conversationId: string;
  presign(input?: Partial<VoiceNotePresign>, actor?: Tokens): Promise<LightMyRequestResponse>;
  confirm(mediaId: string, clientId: string, actor?: Tokens): Promise<LightMyRequestResponse>;
};

async function withConversation(
  test: (fixture: Fixture) => Promise<void>,
  { voiceConsent = true }: { voiceConsent?: boolean } = {},
) {
  await withTestDb(async (fixture) => {
    const app = await buildTestApp({ ...fixture, storage });
    let familyId: string | undefined;
    try {
      const owner = await app.login("01712345678");
      const family = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      expect(family.statusCode, family.body).toBe(201);
      familyId = family.json<{ id: string }>().id;
      if (voiceConsent) {
        const consent = await app.app.inject({
          method: "POST",
          url: "/v1/me/consents",
          headers: app.as(owner),
          payload: { kind: "voice_notes", version: POLICY_VERSION, locale: "bn" },
        });
        expect(consent.statusCode, consent.body).toBe(201);
      }
      await app.drain();
      const [group] = await fixture.sql<{ id: string }[]>`
        select id from comms.conversations where family_id = ${familyId} and kind = 'group'
      `;
      const conversationId = group!.id;
      await test({
        ...fixture,
        app,
        owner,
        familyId,
        conversationId,
        presign: (input = {}, actor = owner) =>
          app.app.inject({
            method: "POST",
            url: `/v1/conversations/${conversationId}/voice-notes`,
            headers: app.as(actor),
            payload: { clientId: randomUUID(), durationMs: 2000, bytes: 200, mime: "audio/mp4", ...input },
          }),
        confirm: (mediaId, clientId, actor = owner) =>
          app.app.inject({
            method: "POST",
            url: `/v1/voice-notes/${mediaId}/confirm`,
            headers: app.as(actor),
            payload: { clientId },
          }),
      });
    } finally {
      if (familyId) await storage.deleteMany(`voice/${familyId}/`);
      await app.close();
    }
  });
}

async function requestUpload(f: Fixture, input: Partial<VoiceNotePresign> = {}) {
  const clientId = input.clientId ?? randomUUID();
  const response = await f.presign({ ...input, clientId });
  expect(response.statusCode, response.body).toBe(201);
  return { ...response.json<VoiceNoteUpload>(), clientId };
}

async function put(upload: VoiceNoteUpload["upload"], bytes: number) {
  const response = await fetch(upload.url, {
    method: upload.method,
    headers: upload.headers,
    body: new Uint8Array(bytes).fill(123),
  });
  expect(response.status, await response.text()).toBe(200);
}

async function stored(f: Fixture, mediaId: string) {
  const [row] = await f.sql<{ status: string; storage_key: string; expires_at: string | Date; bytes: string }[]>`
    select status, storage_key, expires_at, bytes from comms.media where id = ${mediaId}
  `;
  return row!;
}

describe("T-COMM-13 voice notes", () => {
  beforeAll(async () => {
    const client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
    try {
      await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
    } catch (error) {
      const { name } = error as { name?: string };
      if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") throw error;
    } finally {
      client.destroy();
    }
  });

  it.each([
    ["61 seconds", { durationMs: 61_000 }, 413, "media_too_large"],
    ["700 KB", { bytes: 700_000 }, 413, "media_too_large"],
    ["unsupported MIME", { mime: "video/mp4" }, 415, "media_type"],
  ] as const)("rejects %s before presign", async (_label, input, status, code) => {
    await withConversation(async (f) => {
      const presign = vi.spyOn(storage, "presignPut");
      try {
        const response = await f.presign(input);
        expect(response.statusCode, response.body).toBe(status);
        expect(response.json()).toMatchObject({ error: { code } });
        expect(presign).not.toHaveBeenCalled();
      } finally {
        presign.mockRestore();
      }
    });
  });

  it("requires the recorded voice storage consent", async () => {
    await withConversation(
      async (f) => {
        const response = await f.presign();
        expect(response.statusCode, response.body).toBe(403);
        expect(response.json()).toMatchObject({ error: { code: "consent_required" } });
        expect(await f.sql`select id from comms.media`).toEqual([]);
      },
      { voiceConsent: false },
    );
  });

  it("blocks new uploads and confirmation of an existing upload while the family is suspended", async () => {
    await withConversation(async (f) => {
      const { mediaId, upload, clientId } = await requestUpload(f);
      await put(upload, 200);
      await f.sql`update families.families set status = 'suspended' where id = ${f.familyId}`;

      const responses = await Promise.all([f.presign(), f.confirm(mediaId, clientId)]);
      for (const response of responses) {
        expect(response.statusCode, response.body).toBe(423);
        expect(response.json()).toMatchObject({ error: { code: "family_suspended" } });
      }
      expect(await stored(f, mediaId)).toMatchObject({ status: "pending" });
      expect(await f.sql`select id from comms.messages where media_id = ${mediaId}`).toEqual([]);
    });
  });

  it.each(["audio/mp4", "audio/webm;codecs=opus"])("presigns, uploads and confirms %s", async (mime) => {
    await withConversation(async (f) => {
      const { mediaId, upload, clientId } = await requestUpload(f, { mime, durationMs: 60_000, bytes: 200 });
      const signed = new URL(upload.url);
      expect(upload.headers).toMatchObject({ "Content-Type": mime, "If-None-Match": "*" });
      expect(signed.searchParams.get("X-Amz-SignedHeaders")).toContain("if-none-match");
      expect(signed.searchParams.get("X-Amz-Expires")).toBe("600");
      expect(Date.parse(upload.expiresAt) - FIXED_NOW.getTime()).toBe(600_000);
      const pending = await stored(f, mediaId);
      const extension = mime.startsWith("audio/webm") ? "webm" : "m4a";
      const partition = FIXED_NOW.toISOString().slice(0, 7).replace("-", "/");
      expect(pending).toMatchObject({
        status: "pending",
        storage_key: `voice/${f.familyId}/${partition}/${mediaId}.${extension}`,
      });
      expect(new Date(pending.expires_at).getTime() - FIXED_NOW.getTime()).toBe(180 * 86_400_000);
      await put(upload, 220);
      const confirmed = await f.confirm(mediaId, clientId);
      expect(confirmed.statusCode, confirmed.body).toBe(201);
      const message = confirmed.json<Message>();
      expect(message).toMatchObject({
        kind: "voice",
        mediaId,
        clientId,
        conversationId: f.conversationId,
        durationMs: 60_000,
        meta: { durationMs: 60_000 },
      });
      const ready = await stored(f, mediaId);
      expect(ready.status).toBe("ready");
      expect(Number(ready.bytes)).toBe(220);
      if (process.env.STORAGE_TEST_VERIFY_CONDITIONAL_PUT === "1") {
        // The local S3 mock can ignore preconditions. On MinIO a signed retry must leave the confirmed file intact.
        const replay = await fetch(upload.url, {
          method: upload.method,
          headers: upload.headers,
          body: new Uint8Array(5),
        });
        expect(replay.status, await replay.text()).toBe(412);
        expect(await storage.head(ready.storage_key)).toMatchObject({ bytes: 220 });
      }
      expect(await f.sql`select payload from platform.outbox where name = 'comms.MessageSent.v1'`).toEqual([
        { payload: expect.objectContaining({ messageId: message.id, kind: "voice", preview: "ভয়েস মেসেজ" }) },
      ]);
    });
  });

  it("rejects a missing upload without creating a message", async () => {
    await withConversation(async (f) => {
      const { mediaId, clientId } = await requestUpload(f);
      const result = await f.confirm(mediaId, clientId);
      expect(result.statusCode, result.body).toBe(409);
      expect(result.json()).toMatchObject({ error: { code: "upload_mismatch" } });
      expect((await stored(f, mediaId)).status).toBe("deleted");
      expect(await f.sql`select id from comms.messages`).toEqual([]);
    });
  });

  it("deletes a stored object when its byte count does not match the declaration", async () => {
    await withConversation(async (f) => {
      const { mediaId, upload, clientId } = await requestUpload(f, { bytes: 200 });
      await put(upload, 221);
      const { storage_key: key } = await stored(f, mediaId);
      expect(await storage.head(key)).toMatchObject({ bytes: 221 });
      const response = await f.confirm(mediaId, clientId);
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ error: { code: "upload_mismatch" } });
      expect((await stored(f, mediaId)).status).toBe("deleted");
      expect(await storage.head(key)).toBeNull();
    });
  });

  it("confirms once when concurrent requests or new presigns reuse the client UUID", async () => {
    await withConversation(async (f) => {
      const first = await requestUpload(f);
      const retry = await requestUpload(f, { clientId: first.clientId });
      await Promise.all([put(first.upload, 200), put(retry.upload, 200)]);
      const responses = await Promise.all([
        f.confirm(first.mediaId, first.clientId),
        f.confirm(retry.mediaId, retry.clientId),
        f.confirm(first.mediaId, first.clientId),
      ]);
      expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 200, 201]);
      const messages = responses.map((res) => res.json<Message>());
      expect(new Set(messages.map((m) => m.id)).size).toBe(1);
      expect(await f.sql`select id from comms.messages`).toHaveLength(1);
      expect(await f.sql`select payload from platform.outbox where name = 'comms.MessageSent.v1'`).toHaveLength(1);
      const unused = messages[0]!.mediaId === first.mediaId ? retry.mediaId : first.mediaId;
      const discarded = await stored(f, unused);
      expect(discarded.status).toBe("deleted");
      expect(await storage.head(discarded.storage_key)).toBeNull();
    });
  });

  it("rate limits the 41st upload in a day", async () => {
    await withConversation(async (f) => {
      for (let i = 0; i < 40; i++) {
        const response = await f.presign();
        expect(response.statusCode, response.body).toBe(201);
      }
      const response = await f.presign();
      expect(response.statusCode, response.body).toBe(429);
      expect(response.json()).toMatchObject({ error: { code: "rate_limited" } });
      expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    });
  });

  it("hides uploads from non-members and requires the same sender and client UUID", async () => {
    await withConversation(async (f) => {
      const outsider = await f.app.login("01812345678");
      expect((await f.presign({}, outsider)).statusCode).toBe(404);
      const { mediaId, clientId } = await requestUpload(f);
      expect((await f.confirm(mediaId, clientId, outsider)).statusCode).toBe(404);
      expect((await f.confirm(mediaId, randomUUID())).statusCode).toBe(404);
      expect((await stored(f, mediaId)).status).toBe("pending");
    });
  });
});
