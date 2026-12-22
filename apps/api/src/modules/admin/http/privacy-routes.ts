import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import { appendAudit } from "../infra/audit-append.js";
import type { PrivacyQueue } from "../app/privacy-queue.js";
import type { StaffAuth, StaffPrincipal } from "../app/staff-auth.js";
import { PERMISSIONS } from "../domain/permissions.js";
import type { Db } from "../../../platform/db.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const IdParam = z.object({ id: z.uuid() });
const ListQuery = z.object({
  status: z.enum(["open", "done", "rejected"]).optional(),
  kind: z.enum(["export", "erasure"]).optional(),
});
const STEP_KEYS = [
  "identity_checked",
  "owner_transfer_needed",
  "export_offered",
  "erase_data",
  "confirmation_sent",
] as const;
const Advance = z.object({ step: z.enum(STEP_KEYS), reason: z.string().trim().min(10).max(500) });
const Reject = z.object({ reason: z.string().trim().min(10).max(500) });

export interface PrivacyRoutesDeps {
  auth: StaffAuth;
  queue: PrivacyQueue;
  db: Db;
  clock: () => Date;
}

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function privacyRoutes(scope: FastifyInstance, deps: PrivacyRoutesDeps): void {
  const tags = ["admin-privacy"];

  /** Staff token plus a permission; a denial is audited as `auth.denied` (T-ADM-03). */
  async function allow(req: FastifyRequest, permission: string): Promise<StaffPrincipal> {
    const p = await requireStaffPrincipal(req, deps.auth);
    if (!(PERMISSIONS[permission] ?? []).includes(p.role as never)) {
      await appendAudit(deps.db, deps.clock(), {
        staffId: p.staffId,
        action: "auth.denied",
        targetType: "route",
        targetId: `${req.method} ${req.routeOptions.url ?? req.url}`,
        requestId: req.id,
        details: { permission },
      });
      throw new HttpError(403, "forbidden", "You do not have permission for this action");
    }
    return p;
  }

  const audit = (p: StaffPrincipal, req: FastifyRequest, action: string, id: string, reason: string, details = {}) =>
    appendAudit(deps.db, deps.clock(), {
      staffId: p.staffId,
      action,
      targetType: "privacy_request",
      targetId: id,
      reason,
      requestId: req.id,
      details,
    });

  route(
    scope,
    {
      method: "GET",
      url: "/privacy-requests",
      schema: { querystring: ListQuery, tags, summary: "Privacy queue", ...docs.object },
    },
    async (req) => {
      await allow(req, "privacy.handle");
      return deps.queue.list(req.query as z.infer<typeof ListQuery>);
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/privacy-requests/:id",
      schema: { params: IdParam, tags, summary: "Privacy request", ...docs.object },
    },
    async (req) => {
      await allow(req, "privacy.handle");
      return deps.queue.detail((req.params as z.infer<typeof IdParam>).id);
    },
  );

  route(
    scope,
    {
      method: "POST",
      url: "/privacy-requests/:id/advance",
      schema: { params: IdParam, body: Advance, tags, summary: "Advance a privacy request", ...docs.object },
    },
    async (req) => {
      const p = await allow(req, "privacy.handle");
      const { id } = req.params as z.infer<typeof IdParam>;
      const body = req.body as z.infer<typeof Advance>;
      const out = await deps.queue.advance(id, body.step);
      await audit(p, req, "privacy.advance", id, body.reason, { step: body.step });
      return out;
    },
  );

  route(
    scope,
    {
      method: "POST",
      url: "/privacy-requests/:id/reject",
      schema: { params: IdParam, body: Reject, tags, summary: "Reject a privacy request", ...docs.object },
    },
    async (req) => {
      const p = await allow(req, "privacy.handle");
      const { id } = req.params as z.infer<typeof IdParam>;
      const body = req.body as z.infer<typeof Reject>;
      const out = await deps.queue.reject(id, body.reason);
      await audit(p, req, "privacy.reject", id, body.reason);
      return out;
    },
  );
}
