import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { purgeDeleted } from "./jobs.js";
import { MemoryObjectStorage } from "../../platform/storage/memory.js";

type Db = Parameters<Parameters<typeof withTestDb>[0]>[0];
const txn = { type: "expense", amountPaisa: 50_000, occurredAt: "2026-01-10T06:00:00.000Z", note: "bajar" };

async function setup({ db, sql }: Db) {
  const storage = new MemoryObjectStorage();
  const t = await buildTestApp({ db, sql, storage });
  const owner = await t.login("01711111111");
  const member = await t.login("01722222222");
  const fam = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(owner),
    payload: { name: "পরিবার" },
  });
  const familyId = fam.json<{ id: string }>().id;
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role: "member" },
  });
  await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(member),
  });
  const base = `/v1/families/${familyId}/transactions`;
  const create = async (who: Tokens) => {
    const c = await t.app.inject({ method: "POST", url: base, headers: t.as(who), payload: txn });
    expect(c.statusCode).toBe(201);
    return c.json<{ id: string }>().id;
  };
  const presign = (who: Tokens, id: string, body: unknown) =>
    t.app.inject({ method: "POST", url: `${base}/${id}/attachment`, headers: t.as(who), payload: body as object });
  const confirm = (who: Tokens, id: string, key: string) =>
    t.app.inject({ method: "POST", url: `${base}/${id}/attachment/confirm`, headers: t.as(who), payload: { key } });
  const get = async (who: Tokens, id: string) =>
    (await t.app.inject({ method: "GET", url: `${base}/${id}`, headers: t.as(who) })).json<{
      attachmentUrl: string | null;
    }>();
  /** presign, "upload", confirm */
  const attach = async (who: Tokens, id: string, type = "image/jpeg", size = 100) => {
    const p = await presign(who, id, { contentType: type, bytes: size });
    expect(p.statusCode, p.body).toBe(200);
    const { key } = p.json<{ key: string }>();
    await storage.putObject(key, new Uint8Array(size), type);
    const c = await confirm(who, id, key);
    expect(c.statusCode, c.body).toBe(200);
    return key;
  };
  return { t, owner, member, familyId, base, create, presign, confirm, get, attach, storage };
}

describe("receipt attachments (db)", () => {
  it("presign returns a url valid for ten minutes", async () => {
    await withTestDb(async (d) => {
      const { t, member, familyId, create, presign } = await setup(d);
      const id = await create(member);
      const res = await presign(member, id, { contentType: "image/png", bytes: 1000 });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ uploadUrl: string; headers: Record<string, string>; key: string; expiresAt: string }>();
      expect(body.key).toMatch(new RegExp(`^receipts/${familyId}/${id}/[0-9a-f-]{36}\\.png$`));
      expect(body.headers).toEqual({ "content-type": "image/png" });
      expect(body.uploadUrl).toContain(body.key);
      const ms = new Date(body.expiresAt).getTime() - FIXED_NOW.getTime();
      expect(ms).toBe(600_000);
      await t.close();
    });
  });

  it("oversize request returns 413", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, presign } = await setup(d);
      const id = await create(member);
      const res = await presign(member, id, { contentType: "image/jpeg", bytes: 5_242_881 });
      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ error: { code: "attachment_too_large" } });
      expect((await presign(member, id, { contentType: "image/jpeg", bytes: 5_242_880 })).statusCode).toBe(200);
      await t.close();
    });
  });

  it("wrong type returns 415", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, presign } = await setup(d);
      const id = await create(member);
      const res = await presign(member, id, { contentType: "application/pdf", bytes: 10 });
      expect(res.statusCode).toBe(415);
      expect(res.json()).toMatchObject({ error: { code: "attachment_type" } });
      await t.close();
    });
  });

  it("confirm without upload returns 422", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, presign, confirm } = await setup(d);
      const id = await create(member);
      const { key } = (await presign(member, id, { contentType: "image/jpeg", bytes: 10 })).json<{ key: string }>();
      const res = await confirm(member, id, key);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ error: { code: "attachment_missing" } });
      await t.close();
    });
  });

  it("confirm with another transaction's key returns 422", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, presign, confirm, storage } = await setup(d);
      const a = await create(member);
      const b = await create(member);
      const { key } = (await presign(member, a, { contentType: "image/jpeg", bytes: 10 })).json<{ key: string }>();
      await storage.putObject(key, new Uint8Array(10), "image/jpeg");
      const res = await confirm(member, b, key);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ error: { code: "attachment_missing" } });
      await t.close();
    });
  });

  it("confirm rejects a wrong type or oversize object", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, presign, confirm, storage } = await setup(d);
      const id = await create(member);
      const { key } = (await presign(member, id, { contentType: "image/jpeg", bytes: 10 })).json<{ key: string }>();
      await storage.putObject(key, new Uint8Array(10), "text/html");
      expect((await confirm(member, id, key)).statusCode).toBe(422);
      await storage.putObject(key, new Uint8Array(5_242_881), "image/jpeg");
      expect((await confirm(member, id, key)).statusCode).toBe(422);
      await t.close();
    });
  });

  it("replacing deletes the old object", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, attach, storage, get } = await setup(d);
      const id = await create(member);
      const first = await attach(member, id);
      expect(storage.objects.has(first)).toBe(true);
      const second = await attach(member, id, "image/webp");
      expect(second).not.toBe(first);
      expect(storage.objects.has(first)).toBe(false);
      expect(storage.objects.has(second)).toBe(true);
      expect((await get(member, id)).attachmentUrl).toContain(second);
      await t.close();
    });
  });

  it("non creator member gets 403", async () => {
    await withTestDb(async (d) => {
      const { t, owner, member, create, presign, confirm, base } = await setup(d);
      const other = await t.login("01733333333");
      void other;
      const id = await create(owner);
      const res = await presign(member, id, { contentType: "image/jpeg", bytes: 10 });
      expect(res.statusCode).toBe(403);
      expect((await confirm(member, id, "x")).statusCode).toBe(403);
      const del = await t.app.inject({ method: "DELETE", url: `${base}/${id}/attachment`, headers: t.as(member) });
      expect(del.statusCode).toBe(403);
      await t.close();
    });
  });

  it("admin may attach to another member's transaction", async () => {
    await withTestDb(async (d) => {
      const { t, owner, member, create, attach } = await setup(d);
      const id = await create(member);
      await attach(owner, id);
      await t.close();
    });
  });

  it("attachmentUrl absent after delete", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, attach, storage, get, base } = await setup(d);
      const id = await create(member);
      const key = await attach(member, id);
      expect((await get(member, id)).attachmentUrl).toContain(key);
      const del = await t.app.inject({ method: "DELETE", url: `${base}/${id}/attachment`, headers: t.as(member) });
      expect(del.statusCode).toBe(204);
      expect(storage.objects.has(key)).toBe(false);
      expect((await get(member, id)).attachmentUrl).toBeNull();
      await t.close();
    });
  });

  it("purge removes the attachment object of a hard-deleted transaction", async () => {
    await withTestDb(async (d) => {
      const { t, member, create, attach, storage, base } = await setup(d);
      const id = await create(member);
      const key = await attach(member, id);
      await t.app.inject({ method: "DELETE", url: `${base}/${id}`, headers: t.as(member) });
      expect(storage.objects.has(key)).toBe(true);
      const at = new Date(FIXED_NOW.getTime() - 40 * 24 * 3600_000).toISOString();
      await d.sql`update ledger.transactions set deleted_at = ${at} where id = ${id}`;
      expect(await purgeDeleted({ db: d.db, storage }, FIXED_NOW)).toBe(1);
      expect(storage.objects.has(key)).toBe(false);
      await t.close();
    });
  });
});
