import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import { appendAuditStandalone } from "../app/audit.js";
import type { FamilyActions } from "../app/family-actions.js";
import type { StaffAuth, StaffPrincipal } from "../app/staff-auth.js";
import { permissionsFor } from "../domain/permissions.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const Params = z.object({ familyId: z.uuid() });
// Bodies are validated by the action service so the documented codes (`reason_required`, `confirm_mismatch`) apply.
const Body = z.record(z.string(), z.unknown());

export interface FamilyActionRoutesDeps {
  auth: StaffAuth;
  actions: FamilyActions;
  db: Db;
  clock: () => Date;
}

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function familyActionRoutes(scope: FastifyInstance, deps: FamilyActionRoutesDeps): void {
  const tags = ["admin-family-actions"];

  /** Staff token plus a permission; a denial is audited as `auth.denied`. */
  async function allow(req: FastifyRequest, permission: string): Promise<StaffPrincipal> {
    const p = await requireStaffPrincipal(req, deps.auth);
    if (!permissionsFor(p.role).includes(permission)) {
      await appendAuditStandalone(deps.db, {
        at: deps.clock(),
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

  const defs: [string, string, keyof FamilyActions][] = [
    ["plan", "families.change_plan", "changePlan"],
    ["quota", "families.adjust_quota", "adjustQuota"],
    ["suspend", "families.suspend", "suspend"],
    ["unsuspend", "families.suspend", "unsuspend"],
    ["transfer-ownership", "families.transfer_ownership", "transferOwnership"],
    ["delete", "families.delete", "scheduleDeletion"],
  ];
  for (const [path, permission, method] of defs) {
    route(
      scope,
      {
        method: "POST",
        url: `/families/:familyId/${path}`,
        schema: { params: Params, body: Body, tags, summary: `Family action: ${path}`, ...docs.object },
      },
      async (req) => {
        const p = await allow(req, permission);
        const { familyId } = req.params as z.infer<typeof Params>;
        return deps.actions[method](familyId, req.body, { staffId: p.staffId, requestId: req.id });
      },
    );
  }
}
