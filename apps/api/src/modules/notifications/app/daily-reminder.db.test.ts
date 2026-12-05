import type { Role } from "@amar-poribar/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, withTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createJobs, type Jobs } from "../../../platform/jobs/jobs.js";
import { FakePushSender } from "../infra/fake-sender.js";
import { DAILY_REMINDER_SWEEP, reminderJobs } from "../jobs.js";
import { minutesInWindow, runDailyReminderSweep } from "./daily-reminder.js";
import { createNotifier, type Profile, type PushTarget } from "./notifier.js";
import { readPreferences, updatePreferences } from "./preferences.js";
import { UNBOUND_REMINDER_PORTS, type ReminderDeps, type ReminderPorts } from "./reminders.js";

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

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const USERS = [A, B, C];
const DATE = "2026-01-15";

/** An instant at `hhmm` Asia/Dhaka (UTC+6, no DST) on `date`. */
const dhaka = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+06:00`);

function setup(start: Date, opts: { logged?: Set<string> } = {}) {
  let now = start;
  const clock = () => now;
  const sender = new FakePushSender(clock);
  const profiles = new Map<string, Profile>(
    USERS.map((id) => [id, { name: null, locale: "bn", numeralStyle: "bn", simpleMode: false }]),
  );
  const targets: PushTarget[] = USERS.map((userId) => ({
    userId,
    deviceId: `dev-${userId.slice(0, 2)}`,
    platform: "android",
    fcmToken: `tok-${userId.slice(0, 2)}`,
    locale: "bn",
  }));
  const notifier = createNotifier({
    db: t.db,
    sender,
    clock,
    getPreferences: (id) => readPreferences(t.db, id),
    identity: {
      getProfile: async (id) => profiles.get(id) ?? null,
      listPushTargets: async (ids) => targets.filter((x) => ids.includes(x.userId)),
      removeDeviceToken: async () => {},
    },
  });
  const loggedCalls: [string, string][] = [];
  const ports: ReminderPorts = {
    ...UNBOUND_REMINDER_PORTS,
    hasLoggedToday: async (userId, date) => {
      loggedCalls.push([userId, date]);
      return opts.logged?.has(userId) ?? false;
    },
  };
  const jobs: Jobs = createJobs({ inline: true, clock });
  const deps: ReminderDeps = {
    db: t.db,
    clock,
    ports: () => ports,
    // Paging is exercised with a page size of 500; the fake returns ids after the cursor, ascending.
    listMemberUserIds: async (after, limit) =>
      [...USERS]
        .sort()
        .filter((id) => after === null || id > after)
        .slice(0, limit),
    getMemberRoles: async () => new Map<string, Role>(),
    enqueue: (name, data, o) => jobs.send(name, data, o),
  };
  for (const def of reminderJobs({ ...deps, notify: (input) => notifier.notify(input) })) jobs.register(def);

  /** Moves the clock forward in 5-minute steps (the sweep interval) up to `to`, running due schedules like the worker would. */
  const advanceTo = async (to: Date) => {
    while (now.getTime() < to.getTime()) {
      now = new Date(Math.min(now.getTime() + 5 * 60_000, to.getTime()));
      await jobs.runDue();
    }
  };
  const jump = (to: Date) => {
    now = to;
  };
  return { sender, jobs, deps, advanceTo, jump, loggedCalls, clock };
}

type Row = { user_id: string; dedupe_key: string; data: Record<string, unknown> };
const reminders = () =>
  t.sql<Row[]>`select user_id, dedupe_key, data from notifications.inbox_items
               where kind = 'daily_reminder' order by user_id`;
const recipients = async () => (await reminders()).map((r) => r.user_id);

describe("daily reminder sweep (FR-NOT-02)", () => {
  it("sends at 21:00 Dhaka", async () => {
    const s = setup(dhaka("20:40"));
    await s.advanceTo(dhaka("20:59"));
    expect(await reminders()).toEqual([]);

    await s.advanceTo(dhaka("21:10"));
    const rows = await reminders();
    expect(rows.map((r) => r.user_id)).toEqual(USERS);
    expect(rows[0]!.dedupe_key).toBe(`daily:${A}:${DATE}`);
    expect(rows[0]!.data).toEqual({ date: DATE });
    // Push travels on the reminders channel, not silenced at 21:00 (outside the default quiet hours).
    const pushes = s.sender.messages();
    expect(pushes).toHaveLength(3);
    expect(pushes[0]!.androidChannelId).toBe("reminders");
    expect(pushes[0]!.data.quiet).not.toBe("1");
  });

  it("custom time 20:30", async () => {
    await updatePreferences(t.db, B, { dailyReminderTime: "20:30" });
    const s = setup(dhaka("20:00"));
    await s.advanceTo(dhaka("20:35"));
    expect(await recipients()).toEqual([B]);

    await s.advanceTo(dhaka("21:05"));
    expect(await recipients()).toEqual([A, B, C]);
    expect((await reminders()).filter((r) => r.user_id === B)).toHaveLength(1);
  });

  it("skips if logged today", async () => {
    const s = setup(dhaka("20:50"), { logged: new Set([A]) });
    await s.advanceTo(dhaka("21:05"));
    expect(await recipients()).toEqual([B, C]);
    expect(s.loggedCalls).toContainEqual([A, DATE]);
  });

  it("skips if disabled", async () => {
    await updatePreferences(t.db, A, { dailyReminderEnabled: false });
    const s = setup(dhaka("20:50"));
    await s.advanceTo(dhaka("21:05"));
    expect(await recipients()).toEqual([B, C]);
  });

  it("skips if kind off", async () => {
    await updatePreferences(t.db, C, { kinds: { daily_reminder: false } });
    const s = setup(dhaka("20:50"));
    await s.advanceTo(dhaka("21:05"));
    // No inbox row either: the reminder is not created at all.
    expect(await recipients()).toEqual([A, B]);
  });

  it("second run same day sends nothing", async () => {
    const s = setup(dhaka("20:50"));
    await s.advanceTo(dhaka("21:05"));
    expect(await recipients()).toEqual(USERS);

    // An overlapping run that lost the window state, and a plain rerun of the job.
    await t.sql`delete from notifications.job_state`;
    await runDailyReminderSweep({ ...s.deps, clock: () => dhaka("21:02") });
    await s.jobs.send(DAILY_REMINDER_SWEEP, {});
    await s.advanceTo(dhaka("23:59"));

    expect(await recipients()).toEqual(USERS);
    expect(s.sender.messages()).toHaveLength(3);
  });

  it("time inside quiet hours still sends if user chose it", async () => {
    await updatePreferences(t.db, A, { dailyReminderTime: "23:00" });
    const s = setup(dhaka("22:50"));
    await s.advanceTo(dhaka("23:05"));
    expect(await recipients()).toEqual([A]);
    // Delivered silently: quiet flag set and the alerts channel instead of a sounding one (FR-NOTIF-05).
    const [push] = s.sender.messages();
    expect(push!.data.quiet).toBe("1");
    expect(push!.androidChannelId).toBe("alerts");
  });

  it("runs missed window after downtime within 2 hours only", async () => {
    // Last run at 20:55, then the worker was down until 22:59: 21:00 is within the last 2 hours.
    const s = setup(dhaka("20:55"));
    await t.sql`insert into notifications.job_state (name, last_run_at) values (${DAILY_REMINDER_SWEEP}, ${dhaka("20:55").toISOString()})`;
    s.jump(dhaka("22:59"));
    await s.jobs.send(DAILY_REMINDER_SWEEP, {});
    expect(await recipients()).toEqual(USERS);

    // Next day: down from 20:55 until 23:01, so 21:00 is more than 2 hours ago and is not sent late.
    const next = "2026-01-16";
    await t.sql`update notifications.job_state set last_run_at = ${dhaka("20:55", next).toISOString()}`;
    s.jump(dhaka("23:01", next));
    await s.jobs.send(DAILY_REMINDER_SWEEP, {});
    const rows = await reminders();
    expect(rows.filter((r) => r.dedupe_key.endsWith(next))).toEqual([]);
  });

  it("advancing the clock across 21:00 gives exactly one reminder per eligible user", async () => {
    await updatePreferences(t.db, B, { dailyReminderEnabled: false });
    const s = setup(dhaka("18:00"));
    await s.advanceTo(dhaka("23:30"));
    expect(await recipients()).toEqual([A, C]);
    expect(
      s.sender
        .messages()
        .map((p) => p.token)
        .sort(),
    ).toEqual(["tok-11", "tok-33"]);
  });
});

describe("minutesInWindow", () => {
  it("lists every Dhaka minute in (from, to], across midnight", () => {
    const w = minutesInWindow(dhaka("23:58"), dhaka("00:02", "2026-01-16"));
    expect([...w]).toEqual([
      ["23:59", DATE],
      ["00:00", "2026-01-16"],
      ["00:01", "2026-01-16"],
      ["00:02", "2026-01-16"],
    ]);
  });

  it("is empty when nothing passed", () => {
    expect(minutesInWindow(dhaka("21:00"), dhaka("21:00")).size).toBe(0);
  });
});

describe("daily reminder in the full app", () => {
  it("skips the user who logged today (ledger) and pushes to the other one's device (identity)", async () => {
    await withTestDb(async ({ db, sql }) => {
      const app = await buildTestApp({ db, sql, clock: () => dhaka("21:02") });
      const owner = await app.login("01711111111");
      const member = await app.login("01722222222");
      const fam = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      const familyId = fam.json<{ id: string }>().id;
      const invite = await app.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: app.as(owner),
        payload: { role: "member" },
      });
      const accepted = await app.app.inject({
        method: "POST",
        url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
        headers: app.as(member),
      });
      expect(accepted.statusCode).toBe(200);
      const device = await app.app.inject({
        method: "PUT",
        url: "/v1/me/devices/dev-m",
        headers: app.as(member),
        payload: { platform: "android", fcmToken: "tok-member", appVersion: "1.0.0", locale: "bn" },
      });
      expect(device.statusCode).toBe(200);
      const logged = await app.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/transactions`,
        headers: app.as(owner),
        payload: { type: "expense", amountPaisa: 50_000, occurredAt: dhaka("20:15").toISOString() },
      });
      expect(logged.statusCode).toBe(201);
      await app.app.inject({ method: "DELETE", url: "/test/push-sink" });

      await app.jobs.send(DAILY_REMINDER_SWEEP, {});

      const rows = await sql<{ user_id: string }[]>`
        select user_id from notifications.inbox_items where kind = 'daily_reminder'`;
      const users = await sql<{ id: string; phone: string }[]>`select id, phone from identity.users`;
      const memberId = users.find((u) => u.phone.endsWith("1722222222"))!.id;
      expect(rows.map((r) => r.user_id)).toEqual([memberId]);
      const sink = await app.app.inject({ method: "GET", url: "/test/push-sink" });
      const pushes = sink.json<{ token: string; androidChannelId: string }[]>();
      expect(pushes.map((p) => [p.token, p.androidChannelId])).toEqual([["tok-member", "reminders"]]);
      await app.close();
    });
  });
});
