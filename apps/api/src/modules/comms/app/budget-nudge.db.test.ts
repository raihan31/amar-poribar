import { randomUUID } from "node:crypto";
import type { MessagePage } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";

type Fixture = TestDb & {
  t: TestApp;
  owner: Tokens;
  ownerId: string;
  recipientId: string;
  familyId: string;
  conversationId: string;
};

async function userId(t: TestApp, user: Tokens) {
  const response = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(user) });
  return response.json<{ user: { id: string } }>().user.id;
}

async function drain(t: TestApp) {
  for (;;) {
    const result = await t.drain();
    expect(result.failed + result.dead).toBe(0);
    if (result.processed === 0) return;
  }
}

async function withFamily(test: (f: Fixture) => Promise<void>) {
  await withTestDb(async (db) => {
    const t = await buildTestApp(db);
    try {
      const owner = await t.login("01711111111");
      const recipient = await t.login("01811111111");
      const ownerId = await userId(t, owner);
      const recipientId = await userId(t, recipient);
      const family = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      expect(family.statusCode).toBe(201);
      const familyId = family.json<{ id: string }>().id;
      const invite = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: t.as(owner),
        payload: { role: "member" },
      });
      expect(invite.statusCode).toBe(201);
      const accepted = await t.app.inject({
        method: "POST",
        url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
        headers: t.as(recipient),
      });
      expect(accepted.statusCode).toBe(200);
      await drain(t);
      const [group] = await db.sql<{ id: string }[]>`select id from comms.conversations
          where family_id = ${familyId} and kind = 'group'`;
      expect(group).toBeDefined();
      await test({ ...db, t, owner, ownerId, recipientId, familyId, conversationId: group!.id });
    } finally {
      await t.close();
    }
  });
}

async function buzz(f: Fixture, extra: Record<string, unknown> = {}) {
  return f.t.app.inject({
    method: "POST",
    url: `/v1/families/${f.familyId}/nudges`,
    headers: f.t.as(f.owner),
    payload: { recipientIds: [f.recipientId], phraseId: "budget_over", source: "budget_alert", ...extra },
  });
}

async function history(f: Fixture) {
  const response = await f.t.app.inject({
    method: "GET",
    url: `/v1/conversations/${f.conversationId}/messages`,
    headers: f.t.as(f.owner),
  });
  expect(response.statusCode).toBe(200);
  return response.json<MessagePage>().items;
}

describe("budget alert buzz (FR-BUD-06)", () => {
  it("requires the budget phrase and UUID sourceRef, and accepts a UUID without a budget lookup", async () => {
    await withFamily(async (f) => {
      const sourceRef = randomUUID();
      for (const extra of [{ phraseId: "come_eat", sourceRef }, {}, { sourceRef: "overall" }, { sourceRef: null }]) {
        const response = await buzz(f, extra);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: { code: "invalid_request" } });
      }
      expect(await f.sql`select 1 from comms.nudges`).toHaveLength(0);

      const result = await buzz(f, { sourceRef });
      expect(result.statusCode).toBe(201);
      const [row] = await f.sql`select source, source_ref, phrase_id from comms.nudges`;
      expect(row).toEqual({ source: "budget_alert", source_ref: sourceRef, phrase_id: "budget_over" });
      await drain(f.t);
      expect(await history(f)).toContainEqual(
        expect.objectContaining({
          kind: "system",
          meta: expect.objectContaining({ card: "nudge", phraseId: "budget_over" }),
        }),
      );
    });
  });

  it("creates one group card across a real threshold alert and replays, with the real record id in the buzz suggestion", async () => {
    await withFamily(async (f) => {
      const budget = await f.t.app.inject({
        method: "PUT",
        url: `/v1/families/${f.familyId}/budgets?month=2026-01`,
        headers: f.t.as(f.owner),
        payload: { budgets: [{ categoryId: null, limitPaisa: 100_000 }] },
      });
      expect(budget.statusCode).toBe(200);
      const [row] = await f.sql<{ id: string }[]>`
        select id from budgeting.budgets where family_id = ${f.familyId} and category_id is null
      `;
      const budgetId = row!.id;
      const expense = await f.t.app.inject({
        method: "POST",
        url: `/v1/families/${f.familyId}/transactions`,
        headers: f.t.as(f.owner),
        payload: { type: "expense", amountPaisa: 80_000, occurredAt: FIXED_NOW.toISOString() },
      });
      expect(expense.statusCode).toBe(201);
      await drain(f.t);
      await f.sql`
        insert into platform.outbox (id, name, payload, family_id)
          select ${randomUUID()}, name, payload, family_id
          from platform.outbox where name = 'budgeting.BudgetThresholdCrossed.v1'
      `;
      await drain(f.t);
      const cards = (await history(f)).filter((m) => m.meta.card === "budget");
      expect(cards).toEqual([
        expect.objectContaining({
          kind: "system",
          senderId: null,
          body: "মোট বাজেট ৮০% শেষ",
          meta: {
            card: "budget",
            categoryName: "মোট",
            categoryNameEn: "Overall",
            threshold: 80,
            month: "2026-01",
            budgetId,
            dedupe: `budget:${budgetId}:2026-01:80`,
          },
        }),
      ]);
      const inbox = await f.sql<{ data: { budgetId: string; suggestNudge: { sourceRef: string } } }[]>`
        select data from notifications.inbox_items
        where user_id = ${f.ownerId} and kind = 'budget_threshold'
      `;
      expect(inbox).toHaveLength(1);
      expect(inbox[0]!.data).toMatchObject({
        budgetId,
        suggestNudge: { phraseId: "budget_over", source: "budget_alert", sourceRef: budgetId },
      });
      expect((await buzz(f, { sourceRef: inbox[0]!.data.suggestNudge.sourceRef })).statusCode).toBe(201);
    });
  });

  it("replays legacy overall events without inventing a sourceRef", async () => {
    await withFamily(async (f) => {
      const bus = new EventBus();
      const old = {
        familyId: f.familyId,
        budgetKey: "overall",
        categoryId: null,
        categoryNameBn: "মোট",
        categoryNameEn: "Overall",
        month: "2026-01",
        threshold: 80,
        level: "warning",
        spentPaisa: 80_000,
        limitPaisa: 100_000,
      } as const;
      await f.db.transaction(async (tx) => {
        await bus.publish(tx, "budgeting.BudgetThresholdCrossed.v1", old);
        await bus.publish(tx, "budgeting.BudgetThresholdCrossed.v1", old);
      });
      await drain(f.t);
      const cards = (await history(f)).filter((m) => m.meta.card === "budget");
      expect(cards).toHaveLength(1);
      expect(cards[0]!.meta).toMatchObject({ categoryName: "মোট", dedupe: "budget:overall:2026-01:80", threshold: 80 });
      expect(cards[0]!.meta).not.toHaveProperty("budgetId");
      const [inbox] = await f.sql<{ data: { suggestNudge: object } }[]>`
        select data from notifications.inbox_items where user_id = ${f.ownerId} and kind = 'budget_threshold'
      `;
      expect(inbox!.data.suggestNudge).not.toHaveProperty("sourceRef");
    });
  });

  it("counts manual and budget buzzes against the same three-per-minute limit", async () => {
    await withFamily(async (f) => {
      const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
      try {
        expect((await buzz(f, { source: "manual", phraseId: "come_eat" })).statusCode).toBe(201);
        expect((await buzz(f, { sourceRef: randomUUID() })).statusCode).toBe(201);
        expect((await buzz(f, { sourceRef: randomUUID() })).statusCode).toBe(201);
        const blocked = await buzz(f, { sourceRef: randomUUID() });
        expect(blocked.statusCode).toBe(429);
        expect(blocked.json()).toMatchObject({ error: { code: "nudge_rate_limited" } });
        expect(await f.sql`select 1 from comms.nudges`).toHaveLength(3);
      } finally {
        now.mockRestore();
      }
    });
  });
});
