import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import { auditDenied } from "../app/denied-audit.js";
import type { StaffAuth, StaffPrincipal } from "../app/staff-auth.js";
import { hasPermission, roleAtLeast, type StaffRole } from "../domain/permissions.js";

const principals = new WeakMap<FastifyRequest, StaffPrincipal>();

/** The staff member resolved by `requireStaff` for this request. */
export function staffOf(req: FastifyRequest): StaffPrincipal {
  const p = principals.get(req);
  if (!p) throw new HttpError(401, "unauthorized", "Missing or invalid token");
  return p;
}

/** Reads the staff bearer token, enforces session rules, and sets `x-staff-token` when the token is renewed. */
export async function resolveStaff(req: FastifyRequest, reply: FastifyReply, auth: StaffAuth): Promise<StaffPrincipal> {
  const cached = principals.get(req);
  if (cached) return cached;
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const result = token ? await auth.authenticateSession(token) : null;
  if (!result) throw new HttpError(401, "unauthorized", "Missing or invalid token");
  const { refreshedToken, ...principal } = result;
  if (refreshedToken) void reply.header("x-staff-token", refreshedToken);
  principals.set(req, principal);
  return principal;
}

export interface GuardDeps {
  auth: StaffAuth;
  db: Db;
  clock: () => Date;
}

/** Route guards for `/admin/v1` (T-ADM-03). Denials are `403 forbidden` and are audited as `auth.denied`. */
export function createGuards(deps: GuardDeps) {
  async function deny(req: FastifyRequest, p: StaffPrincipal, permission: string): Promise<never> {
    await auditDenied(deps.db, {
      at: deps.clock(),
      staffId: p.staffId,
      requestId: String(req.id),
      details: { permission, role: p.role, method: req.method, route: req.routeOptions.url ?? req.url },
    });
    throw new HttpError(403, "forbidden", "You do not have permission to do this");
  }

  /** Requires a valid staff session whose role is at least `minRole`. */
  const requireStaff =
    (minRole: StaffRole = "read_only"): preHandlerHookHandler =>
    async (req, reply) => {
      const p = await resolveStaff(req, reply, deps.auth);
      if (!roleAtLeast(p.role, minRole)) await deny(req, p, `role:${minRole}`);
    };

  /** Requires a valid staff session holding `name` in the permission matrix. */
  const requirePermission =
    (name: string): preHandlerHookHandler =>
    async (req, reply) => {
      const p = await resolveStaff(req, reply, deps.auth);
      if (!hasPermission(p.role, name)) await deny(req, p, name);
    };

  return { requireStaff, requirePermission };
}

export type Guards = ReturnType<typeof createGuards>;
