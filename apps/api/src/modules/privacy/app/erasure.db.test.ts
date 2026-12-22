import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { addMember, createFamily } from "../../../../tests/support/comms-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createPrivacyHooks, type PrivacyHooks } from "../../../platform/privacy-hooks.js";

const DAY = 24 * 3600_000;

/** Stub erase hooks stand in for the modules; the real ones (T-PRIV-04) are not registered here. */
const stubbed = createPrivacyHooks();
const hooks: PrivacyHooks = {
  ...stubbed,
  registerEraseHook: () => {},
};
const calls = { ledger: [] as string[], comms: [] as string[] };
let commsFailures = 0;
stubbed.registerEraseHook("ledger", async (userId) => {
  calls.ledger.push(userId);
  return { deleted: { transactions: 2 }, anonymised: { rows: 1 } };
});
stubbed.registerEraseHook("comms", async (userId) => {
  calls.comms.push(userId);
  if (commsFailures > 0) {
    commsFailures--;
    throw new Error("comms unavailable");
  }
  return { deleted: { messages: 3 } };
});

let db: OwnedTestDb;
let t: TestApp;
let now = new Date("2026-12-04T06:00:00.000Z");

interface User {
  tok: Tokens;
  id: string;
  phone: string;
}
const userIdOf = (tok: Tokens) =>
  (JSON.parse(Buffer.from(tok.accessToken.split(".")[1]!, "base64url").toString("utf8")) as { sub: string }).sub;
const claims = (tok: Tokens) =>
  JSON.parse(Buffer.from(tok.accessToken.split(".")[1]!, "base64url").toString("utf8")) as { scope?: string };
const newPhone = () => `0171${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;

async function newUser(): Promise<User> {
  const phone = newPhone();
  const tok = await t.login(phone);
  return { tok, id: userIdOf(tok), phone };
}
const requestErasure = (tok: Tokens, confirmLast3: string) =>
  t.app.inject({ method: "POST", url: "/v1/me/erasure", headers: t.as(tok), payload: { confirmLast3 } });
const sweep = () => t.jobs.send("privacy.erasure-sweep", {});
const retry = () => t.jobs.send("privacy.erase-retry", {});
const rowOf = async (userId: string) => {
  const [r] = await db.sql<
    { id: string; status: string; step: string; grace_until: string; due_at: string; meta: Record<string, unknown> }[]
  >`select id, status, step, grace_until::text, due_at::text, meta from privacy.requests where user_id = ${userId} and kind = 'erasure' order by requested_at desc limit 1`;
  return { ...r!, grace_until: new Date(r!.grace_until), due_at: new Date(r!.due_at) };
};

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql, privacyHooks: hooks, clock: () => now });
});

afterAll(async () => {
  await t?.close();
  await db?.drop();
});

describe("privacy erasure (FR-PRIV-04, AC-28)", () => {
  it("confirm digits required", async () => {
    const u = await newUser();
    const wrong = u.phone.slice(-3) === "000" ? "111" : "000";
    for (const body of [wrong, "", u.phone.slice(-2)]) {
      const res = await requestErasure(u.tok, body);
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("confirm_mismatch");
    }
    const none = await t.app.inject({ method: "POST", url: "/v1/me/erasure", headers: t.as(u.tok), payload: {} });
    expect(none.statusCode).toBe(400);
    const rows = await db.sql`select 1 from privacy.requests where user_id = ${u.id}`;
    expect(rows).toHaveLength(0);
  });

  it("sole owner with members blocked", async () => {
    const owner = await newUser();
    const member = await newUser();
    const familyId = await createFamily(t, owner.tok);
    await addMember(t, owner.tok, member.tok, familyId);
    const res = await requestErasure(owner.tok, owner.phone.slice(-3));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: { code: "owner_transfer_needed", details: { families: [{ id: familyId, name: "রহিম পরিবার" }] } },
    });
    expect(await db.sql`select 1 from privacy.requests where user_id = ${owner.id}`).toHaveLength(0);
    // A plain member may delete.
    expect((await requestErasure(member.tok, member.phone.slice(-3))).statusCode).toBe(202);
  });

  it("solo owner allowed and family scheduled", async () => {
    const owner = await newUser();
    const familyId = await createFamily(t, owner.tok);
    const res = await requestErasure(owner.tok, owner.phone.slice(-3));
    expect(res.statusCode).toBe(202);
    const body = res.json<{ requestId: string; status: string; graceUntil: string }>();
    expect(body.status).toBe("open");
    const row = await rowOf(owner.id);
    expect(row.meta).toMatchObject({ scheduledFamilyIds: [familyId] });
    expect(row.step).toBe("grace");
    expect(row.grace_until.getTime() - now.getTime()).toBe(30 * DAY);
    expect(row.due_at.getTime() - now.getTime()).toBe(30 * DAY);
    expect(body.graceUntil).toBe(row.grace_until.toISOString());
    const events = await db.sql<{ payload: Record<string, string> }[]>`
      select payload from platform.outbox where name = 'privacy.ErasureRequested.v1' and payload->>'userId' = ${owner.id}`;
    expect(events.map((e) => e.payload)).toEqual([
      { userId: owner.id, requestId: body.requestId, graceUntil: body.graceUntil },
    ]);
    // A second request is refused while one is open.
    const again = await requestErasure(owner.tok, owner.phone.slice(-3));
    // (sessions are revoked, so a fresh login is needed)
    expect(again.statusCode).toBe(401);
    const login = await t.login(owner.phone);
    const dup = await requestErasure(login, owner.phone.slice(-3));
    expect(dup.statusCode).toBe(403);
  });

  it("login disabled during grace but cancel works", async () => {
    const u = await newUser();
    expect((await requestErasure(u.tok, u.phone.slice(-3))).statusCode).toBe(202);
    // Old sessions are revoked.
    const old = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(u.tok) });
    expect(old.statusCode).toBe(401);
    // Sign-in works but the token is limited.
    const limited = await t.login(u.phone);
    expect(claims(limited).scope).toBe("erasure_cancel");
    const otpLogin = await t.app.inject({ method: "GET", url: "/v1/me", headers: t.as(limited) });
    expect(otpLogin.statusCode).toBe(200);
    for (const [method, url] of [
      ["GET", "/v1/families/00000000-0000-0000-0000-000000000001"],
      ["POST", "/v1/families"],
      ["POST", "/v1/me/export"],
      ["POST", "/v1/auth/logout-all"],
    ] as const) {
      const res = await t.app.inject({ method, url, headers: t.as(limited), payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("erasure_pending");
    }
    // A refreshed token stays limited.
    const refreshed = await t.app.inject({
      method: "POST",
      url: "/v1/auth/refresh",
      payload: { refreshToken: limited.refreshToken },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(claims(refreshed.json<Tokens>()).scope).toBe("erasure_cancel");
    const cancel = await t.app.inject({ method: "DELETE", url: "/v1/me/erasure", headers: t.as(limited) });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json()).toMatchObject({ status: "cancelled" });
    const logout = await t.app.inject({ method: "POST", url: "/v1/auth/logout", headers: t.as(limited) });
    expect(logout.statusCode).toBe(204);
  });

  it("cancel restores", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    const limited = await t.login(u.phone);
    expect((await t.app.inject({ method: "DELETE", url: "/v1/me/erasure", headers: t.as(limited) })).statusCode).toBe(
      200,
    );
    expect((await rowOf(u.id)).status).toBe("cancelled");
    const normal = await t.login(u.phone);
    expect(claims(normal).scope).toBeUndefined();
    expect((await t.app.inject({ method: "GET", url: "/v1/families/x", headers: t.as(normal) })).statusCode).not.toBe(
      403,
    );
    // Nothing left to cancel, and the sweep never touches it.
    now = new Date(now.getTime() + 31 * DAY);
    await sweep();
    expect((await rowOf(u.id)).status).toBe("cancelled");
    expect(calls.ledger).not.toContain(u.id);
    // A new request is possible after a cancellation (sessions of the earlier clock have expired).
    const fresh = await t.login(u.phone);
    expect((await requestErasure(fresh, u.phone.slice(-3))).statusCode).toBe(202);
  });

  it("sweep fires after 30 days", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    now = new Date(now.getTime() + 30 * DAY - 1000);
    await sweep();
    expect((await rowOf(u.id)).status).toBe("open");
    expect(calls.ledger).not.toContain(u.id);
    now = new Date(now.getTime() + 1000);
    await sweep();
    const row = await rowOf(u.id);
    expect(row.status).toBe("done");
    expect(row.step).toBe("done");
    expect(calls.ledger).toContain(u.id);
    const ev = await db.sql<{ payload: Record<string, string> }[]>`
      select payload from platform.outbox where name = 'identity.UserErased.v1' and payload->>'userId' = ${u.id}`;
    expect(ev.map((e) => e.payload)).toEqual([{ userId: u.id, requestId: row.id }]);
    // A cancel after execution started is refused.
    const limited = await t.login(u.phone);
    const late = await t.app.inject({ method: "DELETE", url: "/v1/me/erasure", headers: t.as(limited) });
    expect(late.statusCode).toBe(404);
  });

  it("all hooks reported then done", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    now = new Date(now.getTime() + 31 * DAY);
    await sweep();
    const row = await rowOf(u.id);
    const progress = await db.sql<{ module: string; status: string }[]>`
      select module, status from privacy.erase_progress where request_id = ${row.id} order by module`;
    expect(progress).toEqual([
      { module: "comms", status: "done" },
      { module: "ledger", status: "done" },
    ]);
    expect(row.status).toBe("done");
    expect(row.meta.timedOutModules).toEqual([]);
  });

  it("timeouts retried", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    now = new Date(now.getTime() + 31 * DAY);
    commsFailures = 3;
    await sweep();
    let row = await rowOf(u.id);
    expect(row.status).toBe("in_progress");
    expect(row.step).toBe("executing");
    // Within 6 hours the retry job keeps the request open and re-runs only what is missing.
    now = new Date(now.getTime() + 30 * 60_000);
    await retry();
    row = await rowOf(u.id);
    expect(row.status).toBe("in_progress");
    expect(calls.ledger.filter((x) => x === u.id)).toHaveLength(1);
    // After 6 hours it is marked done and lists the module that never finished.
    now = new Date(now.getTime() + 6 * 3600_000);
    commsFailures = 2;
    await retry();
    row = await rowOf(u.id);
    expect(row.status).toBe("done");
    expect(row.meta.timedOutModules).toEqual(["comms"]);
    // The next retry succeeds and clears the list.
    now = new Date(now.getTime() + 30 * 60_000);
    await retry();
    row = await rowOf(u.id);
    expect(row.meta.timedOutModules).toEqual([]);
    expect(row.meta.report).toMatchObject({ comms: { deleted: { messages: 3 } } });
  });

  it("a module that never finishes is flagged after 24 hours", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    now = new Date(now.getTime() + 31 * DAY);
    commsFailures = 1000;
    await sweep();
    now = new Date(now.getTime() + 7 * 3600_000);
    await retry();
    expect((await rowOf(u.id)).status).toBe("done");
    now = new Date(now.getTime() + 18 * 3600_000);
    await retry();
    const row = await rowOf(u.id);
    expect(row.meta).toMatchObject({ flagged: true, timedOutModules: ["comms"] });
    commsFailures = 0;
  });

  it("report has counts only", async () => {
    const u = await newUser();
    await requestErasure(u.tok, u.phone.slice(-3));
    now = new Date(now.getTime() + 31 * DAY);
    await sweep();
    const row = await rowOf(u.id);
    expect(row.meta.report).toEqual({
      ledger: { deleted: { transactions: 2 }, anonymised: { rows: 1 } },
      comms: { deleted: { messages: 3 } },
    });
    const text = JSON.stringify(row.meta);
    expect(text).not.toContain(u.phone);
    expect(text).not.toContain(u.id);
    // Counts are numbers everywhere.
    const leaves: unknown[] = [];
    const walk = (v: unknown) => (v && typeof v === "object" ? Object.values(v).forEach(walk) : leaves.push(v));
    walk(row.meta.report);
    expect(leaves.every((x) => typeof x === "number")).toBe(true);
  });
});
