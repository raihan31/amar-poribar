import type { Role } from "@amar-poribar/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, withTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { drainOnce } from "../../../platform/events/drain.js";
import type { EventMap, PayloadOf } from "../../../platform/events/types.js";
import { FakePushSender } from "../infra/fake-sender.js";
import { deliverInvite, registerNotificationHandlers, type HandlerDeps } from "./handlers.js";
import { createNotifier, type Profile, type PushTarget } from "./notifier.js";
import { readPreferences } from "./preferences.js";

let t: OwnedTestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.drop();
});
beforeEach(async () => {
  await t.truncateAll();
});

// 06:00 UTC = 12:00 in Dhaka (outside quiet hours), Dhaka date 2026-01-15.
const NOW = new Date("2026-01-15T06:00:00.000Z");
const FAMILY = "f0000000-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const STRANGER = "99999999-9999-4999-8999-999999999999";

function setup() {
  const sender = new FakePushSender(() => NOW);
  const profiles = new Map<string, Profile>([
    [OWNER, { name: "রহিম", locale: "bn", numeralStyle: "bn", simpleMode: false }],
    [ADMIN, { name: "Karim", locale: "en", numeralStyle: "latin", simpleMode: false }],
    [MEMBER, { name: "সালমা", locale: "bn", numeralStyle: "bn", simpleMode: false }],
  ]);
  const targets: PushTarget[] = [...profiles.keys()].map((userId) => ({
    userId,
    deviceId: `dev-${userId.slice(0, 2)}`,
    platform: "android",
    fcmToken: `tok-${userId.slice(0, 2)}`,
    locale: "bn",
  }));
  const notifier = createNotifier({
    db: t.db,
    sender,
    clock: () => NOW,
    getPreferences: (id) => readPreferences(t.db, id),
    identity: {
      getProfile: async (id) => profiles.get(id) ?? null,
      listPushTargets: async (ids) => targets.filter((x) => ids.includes(x.userId)),
      removeDeviceToken: async () => {},
    },
  });
  const roles = new Map<string, Map<string, Role>>([
    [
      FAMILY,
      new Map<string, Role>([
        [OWNER, "owner"],
        [ADMIN, "admin"],
        [MEMBER, "member"],
      ]),
    ],
  ]);
  const warnings: string[] = [];
  const deps: HandlerDeps = {
    notify: (input) => notifier.notify(input),
    getMemberRoles: async (familyId) => roles.get(familyId) ?? new Map(),
    getProfile: async (id) => profiles.get(id) ?? null,
    clock: () => NOW,
    warn: (msg) => warnings.push(msg),
  };
  const bus = new EventBus();
  registerNotificationHandlers(bus, deps);
  const publish = async <N extends keyof EventMap>(name: N, payload: PayloadOf<N>) => {
    await t.db.transaction(async (tx) => {
      await bus.publish(tx, name, payload);
    });
    return drainOnce(t.db, bus);
  };
  return { sender, deps, bus, publish, warnings };
}

type Row = { user_id: string; kind: string; title: string; body: string; data: Record<string, unknown> };
const inbox = (kind: string) =>
  t.sql<Row[]>`select user_id, kind, title, body, data from notifications.inbox_items where kind = ${kind}`;

const budget80: EventMap["budgeting.BudgetThresholdCrossed.v1"] = {
  familyId: FAMILY,
  budgetId: "b0000000-0000-4000-8000-000000000001",
  budgetKey: "c0000000-0000-4000-8000-000000000001",
  categoryId: "c0000000-0000-4000-8000-000000000001",
  categoryNameBn: "বাজার",
  categoryNameEn: "Groceries",
  month: "2026-01",
  threshold: 80,
  level: "warning",
  spentPaisa: 800000,
  limitPaisa: 1000000,
};

describe("notification event handlers", () => {
  it("budget 80 notifies admins once even if event replays", async () => {
    const s = setup();
    const r1 = await s.publish("budgeting.BudgetThresholdCrossed.v1", budget80);
    expect(r1.failed).toBe(0);
    // A second event with the same facts (publisher replay) and a redelivery of the outbox row.
    await s.publish("budgeting.BudgetThresholdCrossed.v1", budget80);
    await t.sql`update platform.outbox set status = 'pending', next_attempt_at = now()`;
    await t.sql`delete from platform.outbox_deliveries`;
    await drainOnce(t.db, s.bus);

    const rows = await inbox("budget_threshold");
    expect(rows.map((r) => r.user_id).sort()).toEqual([OWNER, ADMIN].sort());
    const owner = rows.find((r) => r.user_id === OWNER)!;
    expect(owner.title).toBe("বাজেট ৮০% শেষ");
    expect(owner.body).toContain("বাজার");
    expect(rows.find((r) => r.user_id === ADMIN)!.body).toContain("Groceries");
    expect(owner.data).toMatchObject({
      familyId: FAMILY,
      budgetId: budget80.budgetId,
      threshold: 80,
      month: "2026-01",
      suggestNudge: { phraseId: "budget_over", source: "budget_alert", sourceRef: budget80.budgetId },
    });
    const suggest = owner.data.suggestNudge as { recipients: string[] };
    expect([...suggest.recipients].sort()).toEqual([OWNER, ADMIN].sort());

    const pushes = s.sender.messages();
    expect(pushes).toHaveLength(2);
    expect(pushes.every((m) => m.androidChannelId === "alerts" && m.priority === "normal")).toBe(true);
    expect(pushes[0]!.collapseKey).toBe(`budget:${budget80.budgetKey}:2026-01:80`);
  });

  it("members without admin role not notified", async () => {
    const s = setup();
    await s.publish("budgeting.BudgetThresholdCrossed.v1", { ...budget80, threshold: 100, level: "exceeded" });
    await s.publish("recurring.BillDue.v1", {
      familyId: FAMILY,
      templateId: "a0000000-0000-4000-8000-000000000001",
      name: "বিদ্যুৎ বিল",
      dueDate: "2026-01-17",
      amountPaisa: 150000,
    });
    const memberRows = await t.sql`select 1 from notifications.inbox_items where user_id = ${MEMBER}`;
    expect(memberRows).toHaveLength(0);
    expect(s.sender.messages().some((m) => m.token === `tok-${MEMBER.slice(0, 2)}`)).toBe(false);
    expect(await inbox("budget_threshold")).toHaveLength(2);
    expect(await inbox("bill_due")).toHaveLength(2);
  });

  it("bill due uses days wording", async () => {
    const s = setup();
    const templateId = "a0000000-0000-4000-8000-000000000001";
    await s.publish("recurring.BillDue.v1", {
      familyId: FAMILY,
      templateId,
      name: "বিদ্যুৎ বিল",
      dueDate: "2026-01-18",
      amountPaisa: 150000,
    });
    const rows = await inbox("bill_due");
    expect(rows.find((r) => r.user_id === OWNER)!.body).toContain("৩ দিন পর");
    expect(rows.find((r) => r.user_id === ADMIN)!.body).toContain("in 3 days");
    expect(rows[0]!.data).toMatchObject({ templateId, dueOn: "2026-01-18", daysBefore: 3 });
    const push = s.sender.messages()[0]!;
    expect(push.androidChannelId).toBe("reminders");
    expect(push.collapseKey).toBe(`bill:${templateId}:2026-01-18:3`);
  });

  it("invite to existing user creates inbox and push", async () => {
    const s = setup();
    await deliverInvite(s.deps, {
      userId: MEMBER,
      kind: "invite",
      title: "পরিবারে আমন্ত্রণ",
      body: "রহিম আপনাকে রহিম পরিবার পরিবারে ডাকছেন",
      data: { token: "tok-abc", inviteId: "i0000000-0000-4000-8000-000000000001", familyId: FAMILY, role: "member" },
      params: { inviter: "রহিম", family: "রহিম পরিবার" },
    });
    const rows = await inbox("invite");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(MEMBER);
    expect(rows[0]!.data).toMatchObject({ token: "tok-abc", familyId: FAMILY, role: "member" });
    const [push] = s.sender.messages();
    expect(push).toMatchObject({ priority: "high", androidChannelId: "alerts" });
    expect(push!.collapseKey).toBe("invite:i0000000-0000-4000-8000-000000000001");
  });

  it("invite to unknown phone calls sms fake", async () => {
    await withTestDb(async ({ db, sql }) => {
      const app = await buildTestApp({ db, sql });
      const owner = await app.login("01711111111");
      const fam = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      const familyId = fam.json<{ id: string }>().id;
      app.fakes.sms.clear();
      const created = await app.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: app.as(owner),
        payload: { phone: "01744444444" },
      });
      await app.drain();
      expect(app.fakes.sms.sent).toHaveLength(1);
      expect(app.fakes.sms.last()!.text).toContain(`/join/${created.json<{ token: string }>().token}`);
      expect(await sql`select 1 from notifications.inbox_items where kind = 'invite'`).toHaveLength(0);
      await app.close();
    });
  });

  it("privacy export ready includes link in data", async () => {
    const s = setup();
    const requestId = "e0000000-0000-4000-8000-000000000001";
    await s.publish("privacy.ExportReady.v1", {
      userId: MEMBER,
      requestId,
      downloadAvailableUntil: "2026-01-22T06:00:00.000Z",
    });
    const rows = await inbox("export_ready");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(MEMBER);
    expect(rows[0]!.data).toMatchObject({
      requestId,
      link: `/v1/me/export/${requestId}`,
      expiresAt: "2026-01-22T06:00:00.000Z",
    });
  });

  it("erasure scheduled goes to the user with the date", async () => {
    const s = setup();
    await s.publish("privacy.ErasureRequested.v1", {
      userId: OWNER,
      requestId: "e0000000-0000-4000-8000-000000000002",
      graceUntil: "2026-02-14T06:00:00.000Z",
    });
    const rows = await inbox("erasure_scheduled");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(OWNER);
    expect(rows[0]!.body).toContain("১৪");
  });

  it("plan change notifies the owner only", async () => {
    const s = setup();
    await s.publish("billing.SubscriptionChanged.v1", {
      familyId: FAMILY,
      planKey: "plus",
      memberLimit: 8,
      aiQuotaMonth: 1000,
      historyMonths: 24,
    });
    const rows = await inbox("plan_changed");
    expect(rows.map((r) => r.user_id)).toEqual([OWNER]);
    expect(rows[0]!.body).toContain("পরিবার প্লাস");
  });

  it("renewal due notifies the owner as plan_changed", async () => {
    const s = setup();
    await s.publish("billing.RenewalDue.v1", {
      familyId: FAMILY,
      planKey: "plus",
      periodEnd: "2026-02-15T06:00:00.000Z",
      reason: "renewal",
    });
    const rows = await inbox("plan_changed");
    expect(rows.map((r) => r.user_id)).toEqual([OWNER]);
  });

  it("dhar due notifies the creator only", async () => {
    const s = setup();
    await s.publish("lending.DharDue.v1", {
      familyId: FAMILY,
      dharId: "d0000000-0000-4000-8000-000000000001",
      createdBy: MEMBER,
      personName: "করিম",
      remainingPaisa: 500000,
      dueOn: "2026-01-16",
      daysBefore: 1,
    });
    const rows = await inbox("dhar_due");
    expect(rows.map((r) => r.user_id)).toEqual([MEMBER]);
    expect(rows[0]!.body).toContain("করিম");
  });

  it("missing user does not throw", async () => {
    const s = setup();
    const results = [
      await s.publish("privacy.ExportReady.v1", {
        userId: STRANGER,
        requestId: "e0000000-0000-4000-8000-000000000003",
        downloadAvailableUntil: "2026-01-22T06:00:00.000Z",
      }),
      await s.publish("lending.DharDue.v1", {
        familyId: FAMILY,
        dharId: "d0000000-0000-4000-8000-000000000002",
        createdBy: STRANGER,
        personName: "করিম",
        remainingPaisa: 500000,
        dueOn: "2026-01-16",
        daysBefore: 1,
      }),
      await s.publish("budgeting.BudgetThresholdCrossed.v1", {
        ...budget80,
        familyId: "f0000000-0000-4000-8000-00000000dead",
      }),
    ];
    expect(results.map((r) => r.failed + r.dead)).toEqual([0, 0, 0]);
    expect(results.map((r) => r.done)).toEqual([1, 1, 1]);
    expect(await t.sql`select 1 from notifications.inbox_items`).toHaveLength(0);
    expect(s.warnings.length).toBeGreaterThanOrEqual(3);
  });
});
