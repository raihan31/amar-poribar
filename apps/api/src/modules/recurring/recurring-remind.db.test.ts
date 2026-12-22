import { describe, expect, it } from "vitest";
import { buildTestApp } from "../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../tests/support/db-test.js";
import { EventBus } from "../../platform/events/bus.js";
import { JOBS_TZ } from "../../platform/jobs/jobs.js";
import { remindJob } from "./jobs.js";
import { templatesRepo } from "./infra/templates.repo.js";
import { recurringSkips } from "./schema.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

/** 09:00 Asia/Dhaka on the given date, as an instant. */
const at = (date: string) => new Date(`${date}T09:00:00+06:00`);

async function run(t: Awaited<ReturnType<typeof buildTestApp>>, db: TestDb, date: string) {
  const def = remindJob({ db: db.db, bus: new EventBus(), clock: () => at(date), logger: t.app.log });
  await def.handler({}, { attempt: 1 });
}

async function template(db: TestDb, over: Partial<Parameters<typeof templatesRepo.insert>[1]> = {}) {
  return templatesRepo.insert(db.db, {
    familyId: FAMILY,
    name: "House rent",
    amountPaisa: 1_200_000,
    dayOfMonth: 10,
    startsOn: "2026-01-01",
    remindDaysBefore: 2,
    createdBy: USER,
    ...over,
  });
}

interface Sent {
  templateId: string;
  kind: string;
  dueOn: string;
  daysUntil: number;
  name: string;
  amountPaisa: number;
}
const sent = async (db: TestDb) =>
  (
    await db.sql<{ payload: Sent }[]>`
      select payload from platform.outbox where name = 'recurring.BillDue.v1' order by id`
  ).map((r) => r.payload);

describe("recurring-remind (db)", () => {
  it("reminder fires on due minus two days", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      const tpl = await template(db);
      await run(t, db, "2026-03-08");
      expect(await sent(db)).toEqual([
        expect.objectContaining({
          templateId: tpl.id,
          kind: "before",
          dueOn: "2026-03-10",
          daysUntil: 2,
          name: "House rent",
          amountPaisa: 1_200_000,
        }),
      ]);
      await run(t, db, "2026-03-07");
      await run(t, db, "2026-03-09");
      expect(await sent(db)).toHaveLength(1);
      await t.close();
    });
  });

  it("reminder fires on the due day if unconfirmed", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db);
      await run(t, db, "2026-03-10");
      expect(await sent(db)).toEqual([expect.objectContaining({ kind: "due", dueOn: "2026-03-10", daysUntil: 0 })]);
      await t.close();
    });
  });

  it("before reminder can belong to next month's bill", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db, { dayOfMonth: 1 });
      await run(t, db, "2026-03-30");
      expect(await sent(db)).toEqual([expect.objectContaining({ kind: "before", dueOn: "2026-04-01" })]);
      await t.close();
    });
  });

  it("confirmed month sends no due reminder", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db, { lastConfirmedMonth: "2026-03" });
      await run(t, db, "2026-03-08");
      await run(t, db, "2026-03-10");
      expect(await sent(db)).toHaveLength(0);
      await t.close();
    });
  });

  it("skipped month sends nothing", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      const tpl = await template(db);
      await db.db.insert(recurringSkips).values({ templateId: tpl.id, month: "2026-03", skippedBy: USER });
      await run(t, db, "2026-03-08");
      await run(t, db, "2026-03-10");
      expect(await sent(db)).toHaveLength(0);
      await t.close();
    });
  });

  it("running the job twice sends once", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db);
      await run(t, db, "2026-03-10");
      await run(t, db, "2026-03-10");
      expect(await sent(db)).toHaveLength(1);
      const [n] = await db.sql<{ n: number }[]>`select count(*)::int n from recurring.reminders_sent`;
      expect(n!.n).toBe(1);
      await t.close();
    });
  });

  it("short month uses the last day", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db, { dayOfMonth: 31 });
      await run(t, db, "2026-11-30");
      expect(await sent(db)).toEqual([expect.objectContaining({ kind: "due", dueOn: "2026-11-30" })]);
      await t.close();
    });
  });

  it("zero remind days sends only the due kind", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db, { remindDaysBefore: 0 });
      await run(t, db, "2026-03-10");
      await run(t, db, "2026-03-09");
      expect((await sent(db)).map((p) => p.kind)).toEqual(["due"]);
      await t.close();
    });
  });

  it("inactive template sends nothing", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      await template(db, { active: false });
      await run(t, db, "2026-03-08");
      await run(t, db, "2026-03-10");
      expect(await sent(db)).toHaveLength(0);
      await t.close();
    });
  });

  it("job schedule uses Asia/Dhaka and 09:00", async () => {
    await withTestDb(async (db) => {
      const t = await buildTestApp({ db: db.db, sql: db.sql });
      const def = remindJob({ db: db.db, bus: new EventBus(), clock: () => new Date(), logger: t.app.log });
      expect(def.name).toBe("recurring.remind");
      expect(def.cron).toBe("0 9 * * *");
      expect(JOBS_TZ).toBe("Asia/Dhaka");
      await t.close();
    });
  });
});
