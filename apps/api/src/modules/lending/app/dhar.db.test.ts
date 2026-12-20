import { randomUUID } from "node:crypto";
import type { Dhar } from "@amar-poribar/shared";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";

type Fixture = TestDb & {
  app: TestApp;
  owner: Tokens;
  admin: Tokens;
  member: Tokens;
  member2: Tokens;
  viewer: Tokens;
  stranger: Tokens;
  familyId: string;
  url: string;
};

async function join(app: TestApp, owner: Tokens, familyId: string, who: Tokens, role: "admin" | "member" | "viewer") {
  const invite = await app.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: app.as(owner),
    payload: { role },
  });
  const token = invite.json<{ token: string }>().token;
  const res = await app.app.inject({ method: "POST", url: `/v1/invites/${token}/accept`, headers: app.as(who) });
  expect(res.statusCode, res.body).toBe(200);
}

async function withFamily(test: (f: Fixture) => Promise<void>) {
  await withTestDb(async (fixture) => {
    const app = await buildTestApp(fixture);
    try {
      const owner = await app.login("01711111111");
      const admin = await app.login("01722222221");
      const member = await app.login("01722222222");
      const member2 = await app.login("01722222223");
      const viewer = await app.login("01733333333");
      const stranger = await app.login("01744444444");
      const created = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      const familyId = created.json<{ id: string }>().id;
      await fixture.sql`update families.families set member_limit = 10 where id = ${familyId}`;
      await join(app, owner, familyId, admin, "member");
      await fixture.sql`update families.family_members set role = 'admin' where family_id = ${familyId} and role = 'member'`;
      await join(app, owner, familyId, member, "member");
      await join(app, owner, familyId, member2, "member");
      await join(app, owner, familyId, viewer, "viewer");
      await test({
        ...fixture,
        app,
        owner,
        admin,
        member,
        member2,
        viewer,
        stranger,
        familyId,
        url: `/v1/families/${familyId}/dhar`,
      });
    } finally {
      await app.close();
    }
  });
}

const call = (f: Fixture, actor: Tokens, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  f.app.app.inject({ method, url, headers: f.app.as(actor), ...(payload ? { payload } : {}) });

const body = (over: object = {}) => ({
  direction: "to_receive",
  personName: "করিম",
  amountPaisa: 500000,
  date: "2026-12-01",
  ...over,
});

async function create(f: Fixture, actor: Tokens, over: object = {}) {
  const res = await call(f, actor, "POST", f.url, body(over));
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Dhar>();
}

describe("dhar (db)", () => {
  it("create both directions", async () => {
    await withFamily(async (f) => {
      const a = await create(f, f.member, { direction: "to_receive", personPhone: "01755555555", note: "ঈদের আগে" });
      const b = await create(f, f.member, { direction: "to_give", dueDate: "2026-12-10" });
      expect(a).toMatchObject({ direction: "to_receive", paidPaisa: 0, remainingPaisa: 500000, status: "open" });
      expect(a.personPhone).toBe("01755555555");
      expect(b).toMatchObject({ direction: "to_give", dueDate: "2026-12-10" });
      const list = await call(f, f.owner, "GET", f.url);
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json<{ items: Dhar[] }>().items).toHaveLength(2);
      const only = await call(f, f.owner, "GET", `${f.url}?direction=to_give`);
      expect(only.json<{ items: Dhar[] }>().items.map((d) => d.id)).toEqual([b.id]);
      const got = await call(f, f.owner, "GET", `${f.url}/${a.id}`);
      expect(got.json<Dhar>().id).toBe(a.id);
      const id = randomUUID();
      const first = await call(f, f.member, "POST", f.url, body({ id }));
      const retry = await call(f, f.member, "POST", f.url, body({ id }));
      expect([first.statusCode, retry.statusCode]).toEqual([201, 200]);
    });
  });

  it("filters by status", async () => {
    await withFamily(async (f) => {
      const late = await create(f, f.member, { dueDate: "2020-01-01" });
      await create(f, f.member, { dueDate: "2099-01-01" });
      const overdue = await call(f, f.member, "GET", `${f.url}?status=overdue`);
      expect(overdue.json<{ items: Dhar[] }>().items.map((d) => d.id)).toEqual([late.id]);
      expect(overdue.json<{ items: Dhar[] }>().items[0]!.status).toBe("overdue");
      await f.sql`update lending.dhar set settled_at = now() where id = ${late.id}`;
      const settled = await call(f, f.member, "GET", `${f.url}?status=settled`);
      expect(settled.json<{ items: Dhar[] }>().items.map((d) => d.id)).toEqual([late.id]);
      const open = await call(f, f.member, "GET", `${f.url}?status=open`);
      expect(open.json<{ items: Dhar[] }>().items).toHaveLength(1);
    });
  });

  it("private hidden from others", async () => {
    await withFamily(async (f) => {
      const secret = await create(f, f.member, { isPrivate: true });
      const shared = await create(f, f.member);
      for (const other of [f.owner, f.admin, f.member2]) {
        const list = await call(f, other, "GET", f.url);
        expect(list.json<{ items: Dhar[] }>().items.map((d) => d.id)).toEqual([shared.id]);
        expect((await call(f, other, "GET", `${f.url}/${secret.id}`)).statusCode).toBe(404);
        expect((await call(f, other, "PATCH", `${f.url}/${secret.id}`, { note: "x" })).statusCode).toBe(404);
        expect((await call(f, other, "DELETE", `${f.url}/${secret.id}`)).statusCode).toBe(404);
      }
      const mine = await call(f, f.member, "GET", f.url);
      expect(mine.json<{ items: Dhar[] }>().items).toHaveLength(2);
    });
  });

  it("viewer 403", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      expect((await call(f, f.viewer, "GET", f.url)).statusCode).toBe(403);
      expect((await call(f, f.viewer, "GET", `${f.url}/${d.id}`)).statusCode).toBe(403);
      expect((await call(f, f.viewer, "POST", f.url, body())).statusCode).toBe(403);
      expect((await call(f, f.viewer, "PATCH", `${f.url}/${d.id}`, { note: "x" })).statusCode).toBe(403);
      expect((await call(f, f.viewer, "DELETE", `${f.url}/${d.id}`)).statusCode).toBe(403);
    });
  });

  it("member edits own only", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      const own = await call(f, f.member, "PATCH", `${f.url}/${d.id}`, { personName: "রহিম", dueDate: "2026-12-30" });
      expect(own.statusCode, own.body).toBe(200);
      expect(own.json<Dhar>()).toMatchObject({ personName: "রহিম", dueDate: "2026-12-30" });
      expect((await call(f, f.member2, "PATCH", `${f.url}/${d.id}`, { note: "x" })).statusCode).toBe(403);
      expect((await call(f, f.member2, "DELETE", `${f.url}/${d.id}`)).statusCode).toBe(403);
      const admin = await call(f, f.admin, "PATCH", `${f.url}/${d.id}`, { note: "admin" });
      expect(admin.statusCode, admin.body).toBe(200);
      expect((await call(f, f.admin, "PATCH", `${f.url}/${d.id}`, { isPrivate: true })).statusCode).toBe(403);
      expect((await call(f, f.member, "DELETE", `${f.url}/${d.id}`)).statusCode).toBe(204);
      expect((await call(f, f.member, "GET", `${f.url}/${d.id}`)).statusCode).toBe(404);
      const [row] = await f.sql`select deleted_at from lending.dhar where id = ${d.id}`;
      expect(row!.deleted_at).not.toBeNull();
    });
  });

  it("amount must be positive", async () => {
    await withFamily(async (f) => {
      for (const amountPaisa of [0, -5, 1.5]) {
        expect((await call(f, f.member, "POST", f.url, body({ amountPaisa }))).statusCode).toBe(400);
      }
      const d = await create(f, f.member);
      expect((await call(f, f.member, "PATCH", `${f.url}/${d.id}`, { amountPaisa: 0 })).statusCode).toBe(400);
      expect((await call(f, f.member, "POST", f.url, body({ personName: "" }))).statusCode).toBe(400);
      expect((await call(f, f.member, "POST", f.url, body({ note: "x".repeat(201) }))).statusCode).toBe(400);
      await expect(
        f.sql`insert into lending.dhar (family_id, direction, person_name, amount_paisa, date, created_by)
              values (${f.familyId}, 'to_give', 'x', 0, '2026-01-01', ${randomUUID()})`,
      ).rejects.toThrow();
    });
  });

  it("cross family 404", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      expect((await call(f, f.stranger, "GET", f.url)).statusCode).toBe(404);
      expect((await call(f, f.stranger, "GET", `${f.url}/${d.id}`)).statusCode).toBe(404);
      expect((await call(f, f.stranger, "POST", f.url, body())).statusCode).toBe(404);
      const other = await call(f, f.stranger, "POST", "/v1/families", { name: "অন্য" });
      const otherId = other.json<{ id: string }>().id;
      expect((await call(f, f.stranger, "GET", `/v1/families/${otherId}/dhar/${d.id}`)).statusCode).toBe(404);
    });
  });
});
