import type { Role } from "@amar-poribar/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { drainOnce } from "../../../platform/events/drain.js";
import { createJobs } from "../../../platform/jobs/jobs.js";
import { FakePushSender } from "../infra/fake-sender.js";
import { reminderJobs } from "../jobs.js";
import { registerNotificationHandlers } from "./handlers.js";
import { createNotifier, type Profile } from "./notifier.js";
import { readPreferences } from "./preferences.js";
import { UNBOUND_REMINDER_PORTS, type DueBillReminder, type ReminderDeps } from "./reminders.js";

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

const FAMILY = "f0000000-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const TEMPLATE = "a0000000-0000-4000-8000-000000000001";

const dhaka = (hhmm: string, date = "2026-01-08") => new Date(`${date}T${hhmm}:00+06:00`);

const bill = (over: Partial<DueBillReminder> = {}): DueBillReminder => ({
  familyId: FAMILY,
  id: TEMPLATE,
  name: "বিদ্যুৎ বিল",
  amountPaisa: 150000,
  dueOn: "2026-01-10",
  daysUntil: 2,
  ...over,
});

function setup(start: Date, due: (date: string) => DueBillReminder[]) {
  let now = start;
  const clock = () => now;
  const sender = new FakePushSender(clock);
  const profiles = new Map<string, Profile>(
    [OWNER, ADMIN, MEMBER].map((id) => [id, { name: null, locale: "bn", numeralStyle: "bn", simpleMode: false }]),
  );
  const notifier = createNotifier({
    db: t.db,
    sender,
    clock,
    getPreferences: (id) => readPreferences(t.db, id),
    identity: {
      getProfile: async (id) => profiles.get(id) ?? null,
      listPushTargets: async () => [],
      removeDeviceToken: async () => {},
    },
  });
  const roles = new Map<string, Role>([
    [OWNER, "owner"],
    [ADMIN, "admin"],
    [MEMBER, "member"],
  ]);
  const asked: string[] = [];
  const jobs = createJobs({ inline: true, clock });
  const deps: ReminderDeps = {
    db: t.db,
    clock,
    ports: () => ({
      ...UNBOUND_REMINDER_PORTS,
      listDueReminders: async (date) => {
        asked.push(date);
        return due(date);
      },
    }),
    listMemberUserIds: async () => [],
    getMemberRoles: async (familyId) => (familyId === FAMILY ? roles : new Map()),
    enqueue: (name, data, o) => jobs.send(name, data, o),
  };
  for (const def of reminderJobs({ ...deps, notify: (input) => notifier.notify(input) })) jobs.register(def);
  const bus = new EventBus();
  registerNotificationHandlers(bus, {
    notify: (input) => notifier.notify(input),
    getMemberRoles: (familyId) => deps.getMemberRoles(familyId),
    getProfile: async (id) => profiles.get(id) ?? null,
    clock,
    warn: () => {},
  });
  const advanceTo = async (to: Date) => {
    while (now.getTime() < to.getTime()) {
      now = new Date(Math.min(now.getTime() + 5 * 60_000, to.getTime()));
      await jobs.runDue();
    }
  };
  return { jobs, bus, advanceTo, asked };
}

type Row = { user_id: string; dedupe_key: string; body: string };
const billRows = () =>
  t.sql<Row[]>`select user_id, dedupe_key, body from notifications.inbox_items
               where kind = 'bill_due' order by user_id`;

describe("bill reminder sweep (FR-REC-03, FR-NOT-03)", () => {
  it("runs at 09:00 Dhaka and notifies owner and admins of a due bill", async () => {
    const s = setup(dhaka("08:40"), () => [bill()]);
    await s.advanceTo(dhaka("08:59"));
    expect(await billRows()).toEqual([]);

    await s.advanceTo(dhaka("09:10"));
    expect(s.asked).toEqual(["2026-01-08"]);
    const rows = await billRows();
    expect(rows.map((r) => r.user_id)).toEqual([OWNER, ADMIN]);
    expect(rows[0]!.dedupe_key).toBe(`bill:${TEMPLATE}:2026-01-10:2`);
    expect(rows[0]!.body).toContain("বিদ্যুৎ বিল");
  });

  it("skips bills BillDue already delivered (any day count)", async () => {
    const s = setup(dhaka("08:55"), () => [bill({ daysUntil: 1 })]);
    // recurring published BillDue the day before (2 days ahead) for the same occurrence.
    await t.db.transaction(async (tx) => {
      await s.bus.publish(tx, "recurring.BillDue.v1", {
        familyId: FAMILY,
        templateId: TEMPLATE,
        name: "বিদ্যুৎ বিল",
        dueDate: "2026-01-10",
        amountPaisa: 150000,
        daysBefore: 2,
      } as never);
    });
    await drainOnce(t.db, s.bus);
    expect(await billRows()).toHaveLength(2);

    await s.advanceTo(dhaka("09:05"));
    const rows = await billRows();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.dedupe_key.endsWith(":2"))).toBe(true);
  });

  it("a second run the same day sends nothing", async () => {
    const s = setup(dhaka("08:55"), () => [bill()]);
    await s.advanceTo(dhaka("09:05"));
    await s.jobs.send("notifications.bill-reminder-sweep", {});
    expect(await billRows()).toHaveLength(2);
  });

  it("ignores overdue bills and does nothing until recurring is bound", async () => {
    const s = setup(dhaka("08:55"), () => [bill({ daysUntil: -1, dueOn: "2026-01-07" })]);
    await s.advanceTo(dhaka("09:05"));
    expect(await billRows()).toEqual([]);

    const unbound = createJobs({ inline: true, clock: () => dhaka("09:00") });
    const deps: ReminderDeps = {
      db: t.db,
      clock: () => dhaka("09:00"),
      ports: () => UNBOUND_REMINDER_PORTS,
      listMemberUserIds: async () => [],
      getMemberRoles: async () => new Map(),
      enqueue: (name, data, o) => unbound.send(name, data, o),
    };
    for (const def of reminderJobs({ ...deps, notify: () => Promise.reject(new Error("unexpected")) }))
      unbound.register(def);
    await unbound.send("notifications.bill-reminder-sweep", {});
    expect(await billRows()).toEqual([]);
  });
});
