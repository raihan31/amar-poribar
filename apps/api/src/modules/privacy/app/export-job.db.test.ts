import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createPrivacyHooks, type PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { storageKeys } from "../../../platform/storage/keys.js";
import { S3ObjectStorage } from "../../../platform/storage/s3.js";
import { readZip } from "../infra/zip.js";

// Defaults match the compose `minio-test` service; override with STORAGE_TEST_* variables (as storage.db.test.ts).
const s3 = {
  endpoint: process.env.STORAGE_TEST_ENDPOINT ?? `http://localhost:${process.env.MINIO_TEST_PORT ?? "9100"}`,
  bucket: process.env.STORAGE_TEST_BUCKET ?? "amar-test",
  accessKey: process.env.STORAGE_TEST_ACCESS_KEY ?? "amar",
  secretKey: process.env.STORAGE_TEST_SECRET_KEY ?? "amar-secret",
  region: "us-east-1",
};
const storage = new S3ObjectStorage(s3);

/** Per-user content the stub hooks return; each user's strings carry a sentinel of that user. */
const sentinel = new Map<string, string>();
let brokenCalls = 0;

const stubbed = createPrivacyHooks();
/**
 * The app registers its real module hooks into the same registry. The stubs below stand in for the modules
 * whose export content this test controls, so the real export registration of those modules is skipped
 * (shopping and lending have no stub: its real hook is left out so the expected file list stays fixed).
 */
const stubbedModules = new Set(["identity", "ledger", "comms", "shopping", "lending"]);
const hooks: PrivacyHooks = {
  ...stubbed,
  registerExportHook: (m, fn) => {
    if (!stubbedModules.has(m)) stubbed.registerExportHook(m, fn);
  },
};
stubbed.registerExportHook("identity", async (userId) => ({
  name: "profile",
  files: [
    {
      path: "profile.json",
      contentType: "application/json",
      body: JSON.stringify({ userId, name: `name ${sentinel.get(userId)}` }),
    },
  ],
}));
stubbed.registerExportHook("ledger", async (userId) => ({
  name: "ledger",
  files: [
    {
      path: "ledger/transactions.csv",
      contentType: "text/csv",
      body: `id,note\nt1,"bazar ${sentinel.get(userId)}"\n`,
    },
    {
      path: "ledger/transactions.json",
      contentType: "application/json",
      body: Buffer.from(JSON.stringify([{ id: "t1", note: `bazar ${sentinel.get(userId)}` }])),
    },
  ],
}));
stubbed.registerExportHook("comms", async (userId) => {
  if (sentinel.get(userId)?.startsWith("BROKEN")) {
    brokenCalls++;
    throw new Error("comms unavailable");
  }
  return {
    name: "comms",
    files: [{ path: "comms/messages.json", contentType: "application/json", body: `["hi ${sentinel.get(userId)}"]` }],
  };
});

let db: OwnedTestDb;
let t: TestApp;
let now = new Date("2026-12-04T06:00:00.000Z");

const userIdOf = (tok: Tokens) =>
  (JSON.parse(Buffer.from(tok.accessToken.split(".")[1]!, "base64url").toString("utf8")) as { sub: string }).sub;
const phone = () => `0171${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;

async function newUser(mark: string) {
  const tok = await t.login(phone());
  const id = userIdOf(tok);
  sentinel.set(id, `${mark}-${id.slice(0, 8)}`);
  return { tok, id, mark: sentinel.get(id)! };
}

async function requestExport(tok: Tokens) {
  return t.app.inject({ method: "POST", url: "/v1/me/export", headers: t.as(tok) });
}

async function status(tok: Tokens, id: string) {
  return t.app.inject({ method: "GET", url: `/v1/me/export/${id}`, headers: t.as(tok) });
}

async function download(url: string) {
  const res = await fetch(url);
  expect(res.status).toBe(200);
  return readZip(Buffer.from(await res.arrayBuffer()));
}

beforeAll(async () => {
  const c = new S3Client({
    endpoint: s3.endpoint,
    region: s3.region,
    forcePathStyle: true,
    credentials: { accessKeyId: s3.accessKey, secretAccessKey: s3.secretKey },
  });
  try {
    await c.send(new CreateBucketCommand({ Bucket: s3.bucket }));
  } catch (e) {
    const n = (e as { name?: string }).name;
    if (n !== "BucketAlreadyOwnedByYou" && n !== "BucketAlreadyExists") throw e;
  }
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql, storage, privacyHooks: hooks, clock: () => now });
});

afterAll(async () => {
  await t?.close();
  await db?.drop();
});

describe("privacy export (FR-PRIV-03, AC-27)", () => {
  it("zip contains own data from every registered hook", async () => {
    const a = await newUser("SENTINEL-A");
    const res = await requestExport(a.tok);
    expect(res.statusCode).toBe(202);
    const body = res.json<{ requestId: string; status: string; dueAt: string }>();
    expect(body.status).toBe("open");
    expect(new Date(body.dueAt).getTime() - now.getTime()).toBe(30 * 24 * 3600_000);

    const st = (await status(a.tok, body.requestId)).json<Record<string, string>>();
    expect(st).toMatchObject({ status: "done", step: "ready" });
    expect(new Date(st.expiresAt!).getTime() - now.getTime()).toBe(7 * 24 * 3600_000);
    const files = await download(st.downloadUrl!);
    expect([...files.keys()].sort()).toEqual(
      [
        "README.txt",
        "comms/messages.json",
        "ledger/transactions.csv",
        "ledger/transactions.json",
        "manifest.json",
        "privacy/requests.json",
        "profile.json",
      ].sort(),
    );
    for (const p of ["profile.json", "ledger/transactions.csv", "ledger/transactions.json", "comms/messages.json"]) {
      expect(files.get(p)!.toString("utf8"), p).toContain(a.mark);
    }
    const requests = JSON.parse(files.get("privacy/requests.json")!.toString("utf8")) as { id: string }[];
    expect(requests.map((r) => r.id)).toEqual([body.requestId]);
    expect(await storage.head(storageKeys.export(a.id, body.requestId))).toMatchObject({
      contentType: "application/zip",
    });

    const events = await db.sql<{ payload: Record<string, string> }[]>`
      select payload from platform.outbox where name = 'privacy.ExportReady.v1' and payload->>'requestId' = ${body.requestId}`;
    expect(events.map((e) => e.payload)).toEqual([
      { userId: a.id, requestId: body.requestId, downloadAvailableUntil: st.expiresAt },
    ]);
  });

  it("contains nothing belonging to another user (sentinel strings of user B absent)", async () => {
    const a = await newUser("SENTINEL-A");
    const b = await newUser("SENTINEL-B");
    const rb = (await requestExport(b.tok)).json<{ requestId: string }>();
    const ra = (await requestExport(a.tok)).json<{ requestId: string }>();
    const files = await download((await status(a.tok, ra.requestId)).json<{ downloadUrl: string }>().downloadUrl);
    const all = [...files.values()].map((f) => f.toString("utf8")).join("\n");
    expect(all).toContain(a.mark);
    expect(all).not.toContain(b.mark);
    expect(all).not.toContain(b.id);
    expect(all).not.toContain(rb.requestId);
  });

  it("manifest hashes match", async () => {
    const a = await newUser("SENTINEL-A");
    const r = (await requestExport(a.tok)).json<{ requestId: string }>();
    const files = await download((await status(a.tok, r.requestId)).json<{ downloadUrl: string }>().downloadUrl);
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8")) as {
      requestId: string;
      generatedAt: string;
      sections: { module: string; status: string; fileCount: number }[];
      files: { path: string; bytes: number; sha256: string }[];
    };
    expect(manifest.requestId).toBe(r.requestId);
    expect(manifest.generatedAt).toBe(now.toISOString());
    expect(manifest.sections.map((s) => [s.module, s.status])).toEqual([
      ["identity", "ok"],
      ["ledger", "ok"],
      ["comms", "ok"],
      ["privacy", "ok"],
    ]);
    expect(manifest.files.map((f) => f.path).sort()).toEqual(
      [...files.keys()].filter((p) => p !== "manifest.json").sort(),
    );
    for (const f of manifest.files) {
      const data = files.get(f.path)!;
      expect(f.bytes, f.path).toBe(data.length);
      expect(f.sha256, f.path).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });

  it("failing hook recorded and rest ok", async () => {
    const a = await newUser("BROKEN-A");
    brokenCalls = 0;
    const r = (await requestExport(a.tok)).json<{ requestId: string }>();
    const st = (await status(a.tok, r.requestId)).json<{ status: string; downloadUrl: string }>();
    expect(st.status).toBe("done");
    const files = await download(st.downloadUrl);
    expect(files.has("comms/messages.json")).toBe(false);
    expect(files.get("profile.json")!.toString("utf8")).toContain(a.mark);
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8")) as {
      sections: { module: string; status: string; reason?: string }[];
    };
    expect(manifest.sections.find((s) => s.module === "comms")).toMatchObject({ status: "failed", reason: "error" });
    expect(manifest.sections.filter((s) => s.status === "ok").map((s) => s.module)).toEqual([
      "identity",
      "ledger",
      "privacy",
    ]);
    const [row] = await db.sql<{ meta: { failedHooks: string[]; retried: boolean } }[]>`
      select meta from privacy.requests where id = ${r.requestId}`;
    expect(row!.meta.failedHooks).toEqual(["comms"]);
    // One automatic re-run, no more (the inline queue runs it at once).
    expect(row!.meta.retried).toBe(true);
    expect(brokenCalls).toBe(2);
    const files2 = await db.sql`select 1 from privacy.export_files where request_id = ${r.requestId}`;
    expect(files2.length).toBe(1);
  });

  it("second request while open 409", async () => {
    const a = await newUser("SENTINEL-A");
    await db.sql`insert into privacy.requests (user_id, kind, step, due_at)
                 values (${a.id}, 'export', 'queued', now() + interval '30 days')`;
    const res = await requestExport(a.tok);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: "export_in_progress" } });
    await db.sql`update privacy.requests set status = 'done' where user_id = ${a.id}`;
    expect((await requestExport(a.tok)).statusCode).toBe(202);
  });

  it("rate limited to 3 a day", async () => {
    const a = await newUser("SENTINEL-A");
    for (let i = 0; i < 3; i++) expect((await requestExport(a.tok)).statusCode).toBe(202);
    const res = await requestExport(a.tok);
    expect(res.statusCode).toBe(429);
  });

  it("download url only for owner", async () => {
    const a = await newUser("SENTINEL-A");
    const b = await newUser("SENTINEL-B");
    const r = (await requestExport(a.tok)).json<{ requestId: string }>();
    expect((await status(b.tok, r.requestId)).statusCode).toBe(404);
    expect((await t.app.inject({ method: "GET", url: `/v1/me/export/${r.requestId}` })).statusCode).toBe(401);
    expect((await status(a.tok, crypto.randomUUID())).statusCode).toBe(404);
    const first = (await status(a.tok, r.requestId)).json<{ downloadUrl: string }>();
    expect(first.downloadUrl).toMatch(/^https?:\/\//);
  });

  it("expired file removed", async () => {
    const a = await newUser("SENTINEL-A");
    const r = (await requestExport(a.tok)).json<{ requestId: string }>();
    const key = storageKeys.export(a.id, r.requestId);
    expect(await storage.head(key)).not.toBeNull();

    const before = now;
    now = new Date(before.getTime() + 6 * 24 * 3600_000);
    await t.jobs.send("privacy.export-cleanup", {});
    expect(await storage.head(key)).not.toBeNull();

    now = new Date(before.getTime() + 7 * 24 * 3600_000 + 1000);
    try {
      await t.jobs.send("privacy.export-cleanup", {});
      expect(await storage.head(key)).toBeNull();
      const rows = await db.sql`select 1 from privacy.export_files where request_id = ${r.requestId}`;
      expect(rows.length).toBe(0);
      const again = await t.login(
        (await db.sql<{ phone: string }[]>`select phone from identity.users where id = ${a.id}`)[0]!.phone,
      );
      const st = (await status(again, r.requestId)).json<Record<string, unknown>>();
      expect(st).toMatchObject({ status: "done", step: "expired" });
      expect(st.downloadUrl).toBeUndefined();
    } finally {
      now = before;
    }
  });

  it("ready within 60s in test (AC-27)", async () => {
    const a = await newUser("SENTINEL-A");
    const started = Date.now();
    const r = (await requestExport(a.tok)).json<{ requestId: string }>();
    let st = (await status(a.tok, r.requestId)).json<{ status: string }>();
    while (st.status !== "done" && Date.now() - started < 60_000) {
      await new Promise((res) => setTimeout(res, 200));
      st = (await status(a.tok, r.requestId)).json<{ status: string }>();
    }
    expect(st.status).toBe("done");
    expect(Date.now() - started).toBeLessThan(60_000);
  });
});
