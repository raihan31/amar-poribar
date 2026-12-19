import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { withTestDb } from "../../../tests/support/db-test.js";
import { testConfig } from "../../../tests/support/config.js";
import { EventBus } from "../../platform/events/bus.js";
import { drainOnce } from "../../platform/events/drain.js";
import { createJobs } from "../../platform/jobs/jobs.js";
import type { ModuleContext } from "../../platform/module.js";
import { MemorySms } from "../../platform/ports/fakes/memory-sms.js";
import { MemoryLimiter } from "../../platform/rate-limit/limiter.js";
import { identityModule } from "./index.js";

const sharedBus = { current: new EventBus() };

async function setup(db: ModuleContext["db"]) {
  const app = Fastify();
  const bus = (sharedBus.current = new EventBus());
  const ctx = {
    db,
    bus,
    config: testConfig(),
    limiter: new MemoryLimiter(),
    ports: { sms: new MemorySms() },
    jobs: createJobs({ inline: true }),
    clock: () => new Date(),
  } as unknown as ModuleContext;
  return identityModule.register(app, ctx);
}

const PHONE = "+8801712345678";

async function seeded(db: ModuleContext["db"], sql: Parameters<Parameters<typeof withTestDb>[0]>[0]["sql"]) {
  const f = await setup(db);
  const { id } = await f.createUserIfMissing(PHONE);
  await sql`update identity.users set name = 'Rahim' where id = ${id}`;
  const chain = crypto.randomUUID();
  await sql`insert into identity.sessions (user_id, chain_id, refresh_hash, expires_at)
    values (${id}, ${chain}, ${"h-" + id}, now() + interval '1 day')`;
  await sql`insert into identity.devices (user_id, device_id, platform) values (${id}, 'd1', 'android')`;
  await sql`insert into identity.consents (user_id, kind, version, locale) values (${id}, 'privacy_policy', 'v1', 'bn')`;
  return { f, id };
}

describe("eraseUser", () => {
  it("eraseUser anonymises phone and name", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.eraseUser(id);
      const [u] = await sql`select phone, name, erased_at from identity.users where id = ${id}`;
      expect(u!.phone).toBe(`erased:${id}`);
      expect(u!.name).toBeNull();
      expect(u!.erased_at).not.toBeNull();
    });
  });

  it("eraseUser revokes sessions and deletes devices", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.eraseUser(id);
      const open = await sql`select 1 from identity.sessions where user_id = ${id} and revoked_at is null`;
      expect(open).toHaveLength(0);
      expect(await sql`select 1 from identity.devices where user_id = ${id}`).toHaveLength(0);
      expect(await sql`select 1 from identity.consents where user_id = ${id}`).toHaveLength(0);
    });
  });

  it("eraseUser publishes UserErased once", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.eraseUser(id);
      await f.eraseUser(id);
      const rows = await sql`select payload from platform.outbox where name = 'identity.UserErased.v1'`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload).toMatchObject({ userId: id });
      expect(typeof (rows[0]!.payload as { erasedAt: string }).erasedAt).toBe("string");
    });
  });

  it("eraseUser is idempotent", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.eraseUser(id);
      const [a] = await sql`select phone, erased_at from identity.users where id = ${id}`;
      await f.eraseUser(id);
      const [b] = await sql`select phone, erased_at from identity.users where id = ${id}`;
      expect(b).toEqual(a);
    });
  });

  it("eraseUser delivers UserErased to a handler registered by another module", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      const got: string[] = [];
      sharedBus.current.on("identity.UserErased.v1", "other.module", (e) => void got.push(e.payload.userId));
      await f.eraseUser(id);
      await drainOnce(db, sharedBus.current);
      expect(got).toEqual([id]);
    });
  });

  it("cancelErasure clears the flag", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.markErasureRequested(id, new Date());
      const [a] = await sql`select erasure_requested_at from identity.users where id = ${id}`;
      expect(a!.erasure_requested_at).not.toBeNull();
      await f.cancelErasure(id);
      const [b] = await sql`select erasure_requested_at from identity.users where id = ${id}`;
      expect(b!.erasure_requested_at).toBeNull();
    });
  });

  it("sign in after erasure returns account_erased", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { f, id } = await seeded(db, sql);
      await f.eraseUser(id);
      await expect(f.requireUser(id)).rejects.toMatchObject({ status: 401 });
      // The old phone number is free again: a new sign-in creates a fresh user, never the erased row.
      const again = await f.createUserIfMissing(PHONE);
      expect(again.id).not.toBe(id);
    });
  });
});
