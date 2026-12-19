import type { SentinelFamily } from "@amar-poribar/fixtures";
import type { RouteMap } from "../modules/admin/test-helpers/crawler.js";

/**
 * Crawler fixtures for every `/admin/v1` operation (T-ADM-13). Keys are `"METHOD /path"` exactly as in
 * `openapi.json`; a new admin route without an entry fails `staff-boundary.db.test.ts` naming the route.
 * Mutating routes carry a valid body (dry run on the disposable fixture database, see `CrawlRequest.phase`).
 */
export interface AdminCtx {
  fam: SentinelFamily;
  /** A staff user (support) that the staff-management actions may change. */
  targetStaffId: string;
  /** The staff owner doing the crawl. */
  selfStaffId: string;
}

const REASON = "Crawler dry run for the staff boundary test";
const f = (c: AdminCtx) => ({ familyId: c.fam.familyId });

export const ADMIN_ROUTE_MAP: RouteMap<AdminCtx> = {
  "GET /admin/v1/ai/cost": () => ({ query: { months: "3" } }),
  "GET /admin/v1/ai/near-quota": () => ({ query: { threshold: "50", limit: "20" } }),
  "GET /admin/v1/audit": () => ({ query: { limit: "50" } }),
  "GET /admin/v1/audit/export.csv": () => ({}),
  "POST /admin/v1/auth/accept-invite": () => ({
    auth: "none",
    body: { token: "not-a-real-invite-token", password: "a fine long passphrase" },
  }),
  "POST /admin/v1/auth/login": () => ({
    auth: "none",
    body: { email: "owner@staff.test", password: "wrong password for the crawler" },
  }),
  "POST /admin/v1/auth/logout": () => ({ auth: "spare", phase: 2 }),
  "POST /admin/v1/auth/totp": () => ({
    auth: "none",
    body: { challengeId: "00000000-0000-4000-8000-000000000000", code: "000000" },
  }),
  "GET /admin/v1/families": () => ({ query: { limit: "50" } }),
  "GET /admin/v1/families.csv": () => ({}),
  "GET /admin/v1/families/{familyId}": (c) => ({ params: f(c) }),
  "POST /admin/v1/families/{familyId}/delete": (c) => ({
    params: f(c),
    phase: 2,
    body: { reason: REASON, confirmFamilyName: "Sentinel Family" },
  }),
  "POST /admin/v1/families/{familyId}/plan": (c) => ({
    params: f(c),
    phase: 1,
    body: { planId: "plus", interval: "month", reason: REASON },
  }),
  "POST /admin/v1/families/{familyId}/quota": (c) => ({
    params: f(c),
    phase: 1,
    body: { extraEntries: 10, reason: REASON },
  }),
  "POST /admin/v1/families/{familyId}/suspend": (c) => ({
    params: f(c),
    phase: 1,
    body: { reason: REASON, confirmFamilyName: "Sentinel Family" },
  }),
  "POST /admin/v1/families/{familyId}/transfer-ownership": (c) => ({
    params: f(c),
    phase: 1,
    body: { toUserId: c.fam.memberUserId, reason: REASON },
  }),
  "POST /admin/v1/families/{familyId}/unsuspend": (c) => ({ params: f(c), phase: 1, body: { reason: REASON } }),
  "GET /admin/v1/health": () => ({ query: { range: "24h" } }),
  "GET /admin/v1/me": () => ({}),
  "GET /admin/v1/overview": () => ({ query: { days: "30" } }),
  "GET /admin/v1/plans": () => ({}),
  "PUT /admin/v1/plans/{planId}": () => ({
    params: { planId: "plus" },
    phase: 1,
    body: { priceMonthPaisa: 29_900, reason: REASON },
  }),
  "GET /admin/v1/privacy-requests": () => ({}),
  "GET /admin/v1/privacy-requests/{id}": (c) => ({ params: { id: c.fam.exportRequestId } }),
  "POST /admin/v1/privacy-requests/{id}/advance": (c) => ({
    params: { id: c.fam.erasureRequestId },
    phase: 1,
    body: { step: "export_offered", reason: REASON },
  }),
  "POST /admin/v1/privacy-requests/{id}/reject": (c) => ({
    params: { id: c.fam.erasureRequestId },
    phase: 1,
    body: { reason: REASON },
  }),
  "GET /admin/v1/staff": () => ({}),
  "POST /admin/v1/staff/invites": () => ({
    phase: 1,
    body: { email: "new.staff@staff.test", role: "support", reason: REASON },
  }),
  "PATCH /admin/v1/staff/{id}": (c) => ({
    params: { id: c.targetStaffId },
    phase: 1,
    body: { role: "read_only", reason: REASON },
  }),
  "POST /admin/v1/staff/{id}/reset-totp": (c) => ({
    params: { id: c.targetStaffId },
    phase: 1,
    body: { reason: REASON },
  }),
  "POST /admin/v1/staff/{id}/unlock": (c) => ({ params: { id: c.targetStaffId }, phase: 1, body: { reason: REASON } }),
};
