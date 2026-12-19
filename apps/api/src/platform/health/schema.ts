import {
  boolean,
  doublePrecision,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const platform = pgSchema("platform");

/** One row per metric per minute, written by `platform.health.sample`; kept 14 days (FR-ADM-10). */
export const healthSamples = platform.table(
  "health_samples",
  {
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    key: text("key").notNull(),
    value: doublePrecision("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.at] })],
);

/**
 * Last run of a scheduled platform job (`backup.run`, `backup.restore-test`, `retention.run`, `audit.verify`), written
 * by the job itself. The health aggregator only reads it (T-ADM-12).
 */
export const jobState = platform.table("job_state", {
  name: text("name").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  lastOk: boolean("last_ok").notNull(),
  failures: integer("failures").notNull().default(0),
});

/** Threshold-rule incidents (T-ADM-12). One open row per rule; titles are fixed strings, never user data. */
export const healthIncidents = platform.table(
  "health_incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rule: text("rule").notNull(),
    severity: text("severity").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull().default("open"),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("health_incidents_open_rule_key")
      .on(t.rule)
      .where(sql`${t.status} = 'open'`),
  ],
);
