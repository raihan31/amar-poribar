import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { EventBus } from "../../platform/events/bus.js";
import { deleteScheduledJob } from "./jobs.js";

type Sql = Parameters<Parameters<typeof withTestDb>[0]>[0]["sql"];

async function setup(t: TestApp, sql: Sql, phones: string[]) {
  const toks: Tokens[] = [];
  for (const p of phones) toks.push(await t.login(p));
  // Users are created in login order, so created_at order matches `phones`.
  const ids = (await sql<{ id: string }[]>`select id from identity.users order by created_at, id`).map((r) => r.id);
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(toks[0]!),
    payload: { name: "পরিবার" },
  });
  return { toks, ids, familyId: res.json<{ id: string }>().id };
}
async function addMember(sql: Sql, familyId: string, userId: string, role: string, joinedAt: string) {
  await sql`insert into families.family_members (family_id, user_id, role, joined_at)
    values (${familyId}, ${userId}, ${role}::families.role, ${joinedAt})`;
}
async function erase(t: TestApp, sql: Sql, userId: string) {
  const payload = { userId, erasedAt: FIXED_NOW.toISOString() };
  await sql`insert into platform.outbox (id, name, payload, occurred_at)
    values (gen_random_uuid(), 'identity.UserErased.v1', ${JSON.stringify(payload)}::jsonb, now())`;
  await t.drain();
}
const roles = async (sql: Sql, familyId: string) =>
  Object.fromEntries(
    (
      await sql<{ user_id: string; role: string }[]>`
      select user_id, role from families.family_members where family_id = ${familyId}`
    ).map((r) => [r.user_id, r.role]),
  );

describe("orphan (family erasure handling)", () => {
  it("owner erased promotes oldest admin", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111", "01722222222", "01733333333", "01744444444"]);
      await addMember(sql, familyId, ids[1]!, "admin", "2026-01-03T00:00:00Z");
      await addMember(sql, familyId, ids[2]!, "admin", "2026-01-02T00:00:00Z");
      await addMember(sql, familyId, ids[3]!, "member", "2026-01-01T00:00:00Z");
      await erase(t, sql, ids[0]!);
      const r = await roles(sql, familyId);
      expect(r[ids[0]!]).toBeUndefined();
      expect(r[ids[2]!]).toBe("owner");
      expect(r[ids[1]!]).toBe("admin");
      const removed = await sql`select 1 from platform.outbox where name = 'families.MemberRemoved.v1'`;
      expect(removed.length).toBe(1);
      await t.close();
    });
  });

  it("no admin promotes oldest member", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111", "01722222222", "01733333333"]);
      await addMember(sql, familyId, ids[1]!, "member", "2026-01-05T00:00:00Z");
      await addMember(sql, familyId, ids[2]!, "member", "2026-01-04T00:00:00Z");
      await erase(t, sql, ids[0]!);
      const r = await roles(sql, familyId);
      expect(r[ids[2]!]).toBe("owner");
      expect(r[ids[1]!]).toBe("member");
      await t.close();
    });
  });

  it("viewer is never promoted", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111", "01722222222", "01733333333"]);
      await addMember(sql, familyId, ids[1]!, "viewer", "2026-01-01T00:00:00Z");
      await addMember(sql, familyId, ids[2]!, "member", "2026-01-09T00:00:00Z");
      await erase(t, sql, ids[0]!);
      const r = await roles(sql, familyId);
      expect(r[ids[2]!]).toBe("owner");
      expect(r[ids[1]!]).toBe("viewer");
      // Only a viewer left: nobody is promoted.
      await erase(t, sql, ids[2]!);
      expect((await roles(sql, familyId))[ids[1]!]).toBe("viewer");
      await t.close();
    });
  });

  it("last member erased schedules deletion", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111"]);
      await erase(t, sql, ids[0]!);
      const [row] = await sql<{ at: Date }[]>`
        select scheduled_deletion_at as at from families.families where id = ${familyId}`;
      expect(new Date(row!.at).getTime()).toBe(FIXED_NOW.getTime() + 30 * 86_400_000);
      const ev = await sql`select 1 from platform.outbox where name = 'families.FamilyScheduledForDeletion.v1'`;
      expect(ev.length).toBe(1);
      await t.close();
    });
  });

  it("deletion job fires FamilyDeleted after 30 days", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111"]);
      await erase(t, sql, ids[0]!);
      let now = new Date(FIXED_NOW.getTime() + 29 * 86_400_000);
      const job = deleteScheduledJob({ db, bus: new EventBus(), clock: () => now });
      await job.handler({}, { attempt: 1 });
      expect((await sql`select 1 from families.families where id = ${familyId}`).length).toBe(1);
      now = new Date(FIXED_NOW.getTime() + 31 * 86_400_000);
      await job.handler({}, { attempt: 1 });
      expect((await sql`select 1 from families.families where id = ${familyId}`).length).toBe(0);
      const ev = await sql`select payload from platform.outbox where name = 'families.FamilyDeleted.v1'`;
      expect(ev.length).toBe(1);
      expect(ev[0]!.payload).toEqual({ familyId });
      await job.handler({}, { attempt: 1 });
      expect((await sql`select 1 from platform.outbox where name = 'families.FamilyDeleted.v1'`).length).toBe(1);
      expect(job.cron).toBe("50 3 * * *");
      await t.close();
    });
  });

  it("handler is idempotent", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { ids, familyId } = await setup(t, sql, ["01711111111", "01722222222"]);
      await addMember(sql, familyId, ids[1]!, "member", "2026-01-02T00:00:00Z");
      await erase(t, sql, ids[0]!);
      await erase(t, sql, ids[0]!);
      expect(await roles(sql, familyId)).toEqual({ [ids[1]!]: "owner" });
      expect((await sql`select 1 from platform.outbox where name = 'families.MemberRemoved.v1'`).length).toBe(1);
      await t.close();
    });
  });
});
