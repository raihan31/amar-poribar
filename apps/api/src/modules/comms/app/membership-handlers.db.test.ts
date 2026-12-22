import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";
import type { Sql } from "../../../platform/db.js";
import { EventBus } from "../../../platform/events/bus.js";
import type { DomainEvent, PayloadOf } from "../../../platform/events/types.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import { BACKFILL_JOB } from "./backfill.js";
import { onMemberJoined, type MembershipDeps } from "./membership-handlers.js";

const OWNER_PHONE = "01711111111";
const JOINER_PHONE = "01722222222";

async function createFamily(t: TestApp, owner: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(owner),
    payload: { name: "রহিম পরিবার" },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>().id;
}

async function join(t: TestApp, owner: Tokens, joiner: Tokens, familyId: string): Promise<void> {
  const inv = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: {},
  });
  const token = inv.json<{ token: string }>().token;
  const res = await t.app.inject({ method: "POST", url: `/v1/invites/${token}/accept`, headers: t.as(joiner) });
  expect(res.statusCode).toBe(200);
}

async function userIdOf(sql: Sql, familyId: string, role: string): Promise<string> {
  const [row] = await sql<{ user_id: string }[]>`
    select user_id from families.family_members where family_id = ${familyId} and role = ${role}`;
  return row!.user_id;
}

async function groups(sql: Sql, familyId: string) {
  return sql<{ id: string; title: string }[]>`
    select id, title from comms.conversations where family_id = ${familyId} and kind = 'group'`;
}

async function memberRows(sql: Sql, conversationId: string) {
  return sql<{ user_id: string; left_at: string | null }[]>`
    select user_id, left_at from comms.conversation_members where conversation_id = ${conversationId}
    order by joined_at, user_id`;
}

async function joinCards(sql: Sql, conversationId: string) {
  return sql<{ meta: { card: string; userId: string }; sender_id: string | null }[]>`
    select meta, sender_id from comms.messages where conversation_id = ${conversationId} and kind = 'system'`;
}

/** Handler deps backed by the real families table (what the families facade answers). */
function depsFor(t: TestApp, sql: Sql): MembershipDeps {
  return {
    db: t.db,
    bus: new EventBus(),
    clock: () => new Date(),
    families: {
      isMember: async (familyId, userId) =>
        (await sql`select 1 from families.family_members where family_id = ${familyId} and user_id = ${userId}`)
          .length > 0,
    },
  };
}

describe("comms membership handlers (db)", () => {
  it("family created creates group with owner", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login(OWNER_PHONE);
      const familyId = await createFamily(t, owner);
      await t.drain();
      const ownerId = await userIdOf(sql, familyId, "owner");
      const group = await groups(sql, familyId);
      expect(group).toEqual([{ id: expect.any(String), title: "সবাই" }]);
      expect(await memberRows(sql, group[0]!.id)).toEqual([{ user_id: ownerId, left_at: null }]);
      // Redelivering the event to the comms handler changes nothing.
      await sql`delete from platform.outbox_deliveries where handler like 'comms.%'`;
      await sql`update platform.outbox set status = 'pending'`;
      expect((await t.drain()).processed).toBeGreaterThan(0);
      expect(await groups(sql, familyId)).toHaveLength(1);
      expect(await memberRows(sql, group[0]!.id)).toEqual([{ user_id: ownerId, left_at: null }]);
      await t.close();
    });
  });

  it("member joined added once on replay", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login(OWNER_PHONE);
      const joiner = await t.login(JOINER_PHONE);
      const familyId = await createFamily(t, owner);
      await join(t, owner, joiner, familyId);
      await t.drain();

      const ownerId = await userIdOf(sql, familyId, "owner");
      const joinerId = await userIdOf(sql, familyId, "member");
      const [group] = await groups(sql, familyId);
      const expected = [ownerId, joinerId].sort();
      const members = async () => (await memberRows(sql, group!.id)).map((m) => m.user_id).sort();
      expect(await members()).toEqual(expected);
      expect(await joinCards(sql, group!.id)).toEqual([
        { meta: { card: "member_joined", userId: joinerId }, sender_id: null },
      ]);

      // Deliver the same MemberJoined event again: no second membership, no second card.
      const [row] = await sql<{ id: string; payload: PayloadOf<"families.MemberJoined.v1"> }[]>`
        select id, payload from platform.outbox where name = 'families.MemberJoined.v1'`;
      const event = {
        id: row!.id,
        name: "families.MemberJoined.v1",
        payload: row!.payload,
        occurredAt: new Date(),
      } satisfies DomainEvent<"families.MemberJoined.v1", PayloadOf<"families.MemberJoined.v1">>;
      await onMemberJoined(depsFor(t, sql), event);
      await onMemberJoined(depsFor(t, sql), event);
      expect(await groups(sql, familyId)).toHaveLength(1);
      expect(await members()).toEqual(expected);
      expect(await joinCards(sql, group!.id)).toHaveLength(1);
      await t.close();
    });
  });

  it("member removed loses access", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login(OWNER_PHONE);
      const joiner = await t.login(JOINER_PHONE);
      const familyId = await createFamily(t, owner);
      await join(t, owner, joiner, familyId);
      await t.drain();
      const ownerId = await userIdOf(sql, familyId, "owner");
      const joinerId = await userIdOf(sql, familyId, "member");
      const [group] = await groups(sql, familyId);
      // A direct conversation (created lazily by T-COMM-04) is closed as well.
      const [direct] = await sql<{ id: string }[]>`
        insert into comms.conversations (family_id, kind, direct_key)
        values (${familyId}, 'direct', ${[ownerId, joinerId].sort().join(":")}) returning id`;
      await sql`insert into comms.conversation_members (conversation_id, user_id)
        values (${direct!.id}, ${ownerId}), (${direct!.id}, ${joinerId})`;
      expect(await conversationsRepo.findForMember(db, group!.id, joinerId)).not.toBeNull();

      const res = await t.app.inject({
        method: "DELETE",
        url: `/v1/families/${familyId}/members/${joinerId}`,
        headers: t.as(owner),
      });
      expect(res.statusCode).toBeLessThan(300);
      await t.drain();

      expect(await conversationsRepo.findForMember(db, group!.id, joinerId)).toBeNull();
      expect(await conversationsRepo.findForMember(db, direct!.id, joinerId)).toBeNull();
      // History and rows stay; the owner keeps access.
      const rows = await memberRows(sql, group!.id);
      expect(Date.parse(rows.find((r) => r.user_id === joinerId)?.left_at ?? "")).toBe(FIXED_NOW.getTime());
      expect(await conversationsRepo.findForMember(db, group!.id, ownerId)).not.toBeNull();
      expect(await conversationsRepo.findForMember(db, direct!.id, ownerId)).not.toBeNull();
      expect(await joinCards(sql, group!.id)).toHaveLength(1);
      await t.close();
    });
  });

  it("rejoin restores", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login(OWNER_PHONE);
      const joiner = await t.login(JOINER_PHONE);
      const familyId = await createFamily(t, owner);
      await join(t, owner, joiner, familyId);
      await t.drain();
      const joinerId = await userIdOf(sql, familyId, "member");
      const [group] = await groups(sql, familyId);
      await t.app.inject({
        method: "DELETE",
        url: `/v1/families/${familyId}/members/${joinerId}`,
        headers: t.as(owner),
      });
      await t.drain();
      expect(await conversationsRepo.findForMember(db, group!.id, joinerId)).toBeNull();

      await join(t, owner, joiner, familyId);
      await t.drain();
      expect(await conversationsRepo.findForMember(db, group!.id, joinerId)).not.toBeNull();
      const rows = await memberRows(sql, group!.id);
      expect(rows.filter((r) => r.user_id === joinerId)).toEqual([{ user_id: joinerId, left_at: null }]);
      expect(await joinCards(sql, group!.id)).toHaveLength(2);
      await t.close();
    });
  });

  it("backfill creates for legacy family", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      // Startup on an empty database ran the backfill and wrote its flag row.
      expect(await sql`select name from comms.job_state`).toEqual([{ name: BACKFILL_JOB }]);

      // A family (owner + member) whose events comms never saw: it predates the module.
      const owner = await t.login(OWNER_PHONE);
      const joiner = await t.login(JOINER_PHONE);
      const familyId = await createFamily(t, owner);
      await join(t, owner, joiner, familyId);
      await sql`delete from platform.outbox`;
      const ownerId = await userIdOf(sql, familyId, "owner");
      const joinerId = await userIdOf(sql, familyId, "member");
      expect(await groups(sql, familyId)).toHaveLength(0);

      // The flag row is present, so the job does nothing.
      await t.jobs.send(BACKFILL_JOB, {});
      expect(await groups(sql, familyId)).toHaveLength(0);

      // Without the flag row, the next start enqueues the job and the family gets its group with both members.
      await sql`delete from comms.job_state`;
      const restarted = await buildTestApp({ db, sql });
      const group = await groups(sql, familyId);
      expect(group).toEqual([{ id: expect.any(String), title: "সবাই" }]);
      expect((await memberRows(sql, group[0]!.id)).map((m) => m.user_id).sort()).toEqual([ownerId, joinerId].sort());
      expect(await sql`select name from comms.job_state`).toEqual([{ name: BACKFILL_JOB }]);

      // Running it again adds nothing.
      await sql`delete from comms.job_state`;
      await restarted.jobs.send(BACKFILL_JOB, {});
      expect(await groups(sql, familyId)).toHaveLength(1);
      expect(await memberRows(sql, group[0]!.id)).toHaveLength(2);
      await restarted.close();
      await t.close();
    });
  });

  it("backfill repairs a legacy group created by a new member event", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      try {
        const owner = await t.login(OWNER_PHONE);
        const joiner = await t.login(JOINER_PHONE);
        const familyId = await createFamily(t, owner);
        await sql`delete from platform.outbox`;
        await join(t, owner, joiner, familyId);
        await t.drain();

        const ownerId = await userIdOf(sql, familyId, "owner");
        const joinerId = await userIdOf(sql, familyId, "member");
        const [group] = await groups(sql, familyId);
        expect(await memberRows(sql, group!.id)).toEqual([{ user_id: joinerId, left_at: null }]);

        await sql`delete from comms.job_state`;
        await t.jobs.send(BACKFILL_JOB, {});

        expect(await groups(sql, familyId)).toEqual([group]);
        expect((await memberRows(sql, group!.id)).map((m) => m.user_id).sort()).toEqual([ownerId, joinerId].sort());
        expect(await joinCards(sql, group!.id)).toHaveLength(1);
      } finally {
        await t.close();
      }
    });
  });
});
