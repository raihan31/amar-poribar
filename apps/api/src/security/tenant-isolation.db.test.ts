import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { VoiceNoteUpload } from "@amar-poribar/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../tests/support/app-test.js";
import { withTestDb } from "../../tests/support/db-test.js";
import { POLICY_VERSION } from "../modules/identity/index.js";
import { MemoryObjectStorage } from "../platform/storage/memory.js";
import {
  ROUTE_FIXTURES,
  seedFamilyA,
  seedOutsiderMember,
  type Call,
  type RouteRequest,
  type TenantCtx,
} from "./route-fixtures.js";

/** Automatic tenant-isolation test (SRS 11.2, NFR-06, AC-07). */

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
type Method = (typeof METHODS)[number];

interface Operation {
  key: string;
  method: Method;
  path: string;
}

interface Allowance {
  operation: string;
  status: number;
  reason: string;
}

const openapi = JSON.parse(readFileSync(new URL("../../openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, Partial<Record<Method, object>>>;
};
const allowlist = (
  JSON.parse(readFileSync(new URL("./tenant-allowlist.json", import.meta.url), "utf8")) as { allow: Allowance[] }
).allow;

/** Path parameters that name a family-scoped resource: any `...Id` (a user id on its own is not one). */
function scopedParams(path: string): string[] {
  const ids = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).filter((n) => /Id$/.test(n));
  // `userId` and `deviceId` (`/v1/me/devices/{deviceId}`) are scoped to the caller, not to a family.
  return ids.length === 1 && (ids[0] === "userId" || ids[0] === "deviceId") ? [] : ids;
}

// Staff routes (`/admin/v1`) cross families by design and reject family tokens outright; the staff boundary
// crawler (T-ADM-13) and each admin route test cover them.
const operations: Operation[] = Object.entries(openapi.paths)
  .filter(([path]) => !path.startsWith("/admin/v1/"))
  .flatMap(([path, item]) =>
    METHODS.filter((m) => item[m] && scopedParams(path).length > 0).map((method) => ({
      key: `${method.toUpperCase()} ${path}`,
      method,
      path,
    })),
  );
const cases = operations.map((o) => [o.key, o] as const);

function buildUrl(op: Operation, req: RouteRequest): string {
  const path = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = req.params[name];
    if (!v) throw new Error(`fixture for ${op.key} has no value for {${name}}`);
    return encodeURIComponent(v);
  });
  const qs = new URLSearchParams(req.query ?? {}).toString();
  return qs ? `${path}?${qs}` : path;
}

describe("tenant isolation: coverage", () => {
  it("selects the family-scoped operations of openapi.json", () => {
    expect(operations.map((o) => o.key)).toContain("GET /v1/families/{familyId}/transactions");
  });

  it("every family-scoped operation has a route fixture", () => {
    const missing = operations.map((o) => o.key).filter((k) => !(k in ROUTE_FIXTURES));
    expect(missing, `add fixtures to route-fixtures.ts for: ${missing.join(", ")}`).toEqual([]);
  });

  it("fixtures and allow-list name only existing operations, with reasons", () => {
    const known = new Set(operations.map((o) => o.key));
    const stale = [...Object.keys(ROUTE_FIXTURES), ...allowlist.map((a) => a.operation)].filter((k) => !known.has(k));
    expect(stale, `remove stale keys: ${stale.join(", ")}`).toEqual([]);
    for (const a of allowlist) expect(a.reason.trim(), `${a.operation} needs a reason`).not.toBe("");
  });
});

// The families and ledger tables are created by the module moves (T-PLAT-24, 25); until their migrations exist
// there is no family to attack, exactly like fixtures.db.test.ts.
const hasAppTables = await withTestDb(async ({ sql }) => {
  const r = await sql<{ ident: string | null; fam: string | null; ledger: string | null; rest: boolean }[]>`
    select coalesce(to_regclass('public.users')::text, to_regclass('identity.users')::text) as ident,
           coalesce(to_regclass('public.family_members')::text, to_regclass('families.family_members')::text) as fam,
           coalesce(to_regclass('public.categories')::text, to_regclass('ledger.categories')::text) as ledger,
           (coalesce(to_regclass('public.budgets'), to_regclass('budgeting.budgets')) is not null
            and coalesce(to_regclass('public.festival_budgets'), to_regclass('budgeting.festival_budgets')) is not null
            and coalesce(to_regclass('public.recurring_templates'), to_regclass('recurring.recurring_templates')) is not null
            and coalesce(to_regclass('public.ai_usage'), to_regclass('ai.ai_usage')) is not null) as rest`;
  // Every route is attacked, so the budgets, recurring and AI tables (T-PLAT-26..30) must exist too.
  return Boolean(r[0]?.ident) && Boolean(r[0]?.fam) && Boolean(r[0]?.ledger) && r[0]?.rest === true;
});

describe.skipIf(!hasAppTables)("tenant isolation: outsider", () => {
  let call: Call;
  let ctx: TenantCtx;
  let ownerA: string;
  let outsider: string;
  let release: () => void = () => {};
  let closed: Promise<void> = Promise.resolve();

  beforeAll(async () => {
    await new Promise<void>((ready, fail) => {
      closed = withTestDb(async ({ db, sql }) => {
        const storage = new MemoryObjectStorage();
        const t = await buildTestApp({ db, sql, storage });
        try {
          // Unauthenticated requests share a 60/min per-IP bucket; give each its own address so the number of
          // routes under test never trips the limiter.
          let anon = 0;
          call = async (method, url, opts) => {
            const res = await t.app.inject({
              method,
              url,
              remoteAddress: opts?.token ? undefined : `10.1.${Math.floor(++anon / 250)}.${(anon % 250) + 1}`,
              payload: opts?.body as Record<string, unknown> | undefined,
              headers: opts?.token ? { authorization: `Bearer ${opts.token}` } : undefined,
            });
            let body: unknown = res.body;
            try {
              body = JSON.parse(res.body);
            } catch {
              /* plain text, e.g. CSV */
            }
            return { status: res.statusCode, body, headers: res.headers };
          };
          const a = await t.login("01712345678");
          const b = await t.login("01812345678");
          const m = await t.login("01912345678");
          const recipient = await t.login("01612345678");
          ownerA = a.accessToken;
          const family = await seedFamilyA(call, a.accessToken, recipient.accessToken);
          await t.drain();
          const [group] = await sql<{ id: string }[]>`
            select id from comms.conversations where family_id = ${family.familyId} and kind = 'group'
          `;
          if (!group) throw new Error("family A has no group conversation");
          const message = await call("POST", `/v1/conversations/${group.id}/messages`, {
            token: a.accessToken,
            body: { id: "e8b9838e-262b-49da-84a7-2bee85adb859", body: "Family A only" },
          });
          if (message.status !== 201) throw new Error("could not seed family A message");
          const consent = await call("POST", "/v1/me/consents", {
            token: ownerA,
            body: { kind: "voice_notes", version: POLICY_VERSION, locale: "bn" },
          });
          if (consent.status !== 201) throw new Error("voice-note consent fixture failed");
          const voiceClientId = randomUUID();
          const voice = await call("POST", `/v1/conversations/${group.id}/voice-notes`, {
            token: ownerA,
            body: { clientId: voiceClientId, durationMs: 500, bytes: 200, mime: "audio/mp4" },
          });
          if (voice.status !== 201) throw new Error("voice-note upload fixture failed");
          const { mediaId } = voice.body as VoiceNoteUpload;
          const [upload] = await sql<{ storage_key: string }[]>`
            select storage_key from comms.media where id = ${mediaId}
          `;
          if (!upload) throw new Error("voice-note storage fixture was not recorded");
          await storage.putObject(upload.storage_key, new Uint8Array(200), "audio/mp4");
          const confirmed = await call("POST", `/v1/voice-notes/${mediaId}/confirm`, {
            token: ownerA,
            body: { clientId: voiceClientId },
          });
          if (confirmed.status !== 201) throw new Error("voice-note confirmation fixture failed");
          const callId = randomUUID();
          await sql`
            insert into comms.call_sessions (id, family_id, initiator_id, mode)
            values (${callId}, ${family.familyId}, ${family.userId}, 'video')
          `;
          await sql`
            insert into comms.call_participants (call_id, user_id, state)
            values (${callId}, ${family.userId}, 'joined')
          `;
          const shoppingListId = randomUUID();
          const shoppingItemId = randomUUID();
          await sql`
            insert into shopping.lists (id, family_id, name, created_by)
            values (${shoppingListId}, ${family.familyId}, 'বাজার', ${family.userId})
          `;
          await sql`
            insert into shopping.items (id, list_id, name, added_by, position)
            values (${shoppingItemId}, ${shoppingListId}, 'চাল', ${family.userId}, 0)
          `;
          const dharId = randomUUID();
          await sql`
            insert into lending.dhar (id, family_id, direction, person_name, amount_paisa, date, created_by)
            values (${dharId}, ${family.familyId}, 'to_receive', 'করিম', 10000, '2026-01-01', ${family.userId})
          `;
          const paymentId = randomUUID();
          await sql`
            insert into billing.subscriptions (family_id, plan_id, interval, state, current_period_start, current_period_end)
            values (${family.familyId}, 'plus', 'month', 'active', now(), now() + interval '30 days')
          `;
          await sql`
            insert into billing.payments (id, family_id, plan_id, interval, provider, amount_paisa, currency, status, created_by)
            values (${paymentId}, ${family.familyId}, 'plus', 'month', 'bkash', 9900, 'BDT', 'paid', ${family.userId})
          `;
          const invoiceId = randomUUID();
          await sql`
            insert into billing.invoices (id, number, family_id, payment_id, plan_id, period_start, period_end, amount_paisa)
            values (${invoiceId}, 'APB-2026-900001', ${family.familyId}, ${paymentId}, 'plus', now(), now() + interval '30 days', 9900)
          `;
          ctx = {
            ...family,
            invoiceId,
            callId,
            dharId,
            paymentId,
            shoppingListId,
            shoppingItemId,
            conversationId: group.id,
            messageId: (message.body as { id: string }).id,
            voiceUploadId: mediaId,
            voiceClientId,
          };
          await seedOutsiderMember(call, b.accessToken, m.accessToken);
          outsider = m.accessToken;
          ready();
          await new Promise<void>((r) => (release = r));
        } finally {
          await t.close();
        }
      }).catch(fail);
    });
  });
  afterAll(async () => {
    release();
    await closed;
  });

  const send = (op: Operation, token?: string) => {
    const req = ROUTE_FIXTURES[op.key]!(ctx);
    return call(op.method.toUpperCase() as Parameters<Call>[0], buildUrl(op, req), { token, body: req.body });
  };

  // Guards the test itself: a fixture with a wrong id would also answer 404, so read routes must work for A.
  it.each(cases.filter(([, op]) => op.method === "get"))("owner of family A can reach %s", async (_k, op) => {
    expect((await send(op, ownerA)).status).not.toBe(404);
  });

  it.each(cases)("outsider gets 404 on %s", async (key, op) => {
    const res = await send(op, outsider);
    const allowed = allowlist.find((a) => a.operation === key);
    if (allowed) return expect(res.status).toBe(allowed.status);
    expect(res.status).toBe(404);
    expect((res.body as { error?: { code?: string } }).error?.code).toBe("not_found");
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  it.each(cases)("unauthenticated gets 401 on %s", async (_k, op) => {
    expect((await send(op)).status).toBe(401);
  });
});
