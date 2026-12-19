import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type OwnedTestDb } from "../../../tests/support/db-test.js";

let db: OwnedTestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.drop();
});

const addStaff = (email: string, role = "support") =>
  db.sql`insert into admin.staff_users (email, name, role, password_hash) values (${email}, 'N', ${role}, 'h')`;
const addAudit = () =>
  db.sql`insert into admin.audit_log (action, target_type, prev_hash, hash)
    values ('x', 'family', ${"0".repeat(64)}, ${"1".repeat(64)}) returning id`;

describe("admin schema", () => {
  it("email unique case-insensitive", async () => {
    await addStaff("Boss@Example.test");
    await expect(addStaff("boss@example.TEST")).rejects.toThrow(/duplicate key|unique/i);
  });

  it("role check", async () => {
    await expect(addStaff("a@example.test", "superuser")).rejects.toThrow(/check constraint/i);
    await addStaff("b@example.test", "read_only");
  });

  it("audit update fails", async () => {
    const [row] = await addAudit();
    await expect(db.sql`update admin.audit_log set action = 'y' where id = ${row!.id}`).rejects.toThrow(/append-only/);
  });

  it("audit delete fails", async () => {
    const [row] = await addAudit();
    await expect(db.sql`delete from admin.audit_log where id = ${row!.id}`).rejects.toThrow(/append-only/);
  });
});
