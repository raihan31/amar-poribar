import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import type { StaffAuth, StaffPrincipal } from "../app/staff-auth.js";

const Login = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(1024),
});
const Totp = z.object({ challengeId: z.uuid(), code: z.string().trim().min(1).max(12) });
const Invite = z.object({ token: z.string().min(16).max(256), password: z.string().min(1).max(1024) });
const IdParam = z.object({ id: z.uuid() });

/** Reads and validates the staff bearer token (the guards of T-ADM-03 build on the same check). */
export async function requireStaffPrincipal(req: FastifyRequest, auth: StaffAuth): Promise<StaffPrincipal> {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const principal = token ? await auth.authenticate(token) : null;
  if (!principal) throw new HttpError(401, "unauthorized", "Missing or invalid token");
  return principal;
}

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function authRoutes(scope: FastifyInstance, auth: StaffAuth): void {
  const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });
  const tags = ["admin-auth"];

  route(
    scope,
    {
      method: "POST",
      url: "/auth/login",
      schema: { body: Login, tags, summary: "Staff login, step 1", ...docs.object },
    },
    async (req) => {
      const body = req.body as z.infer<typeof Login>;
      return auth.login(body.email, body.password);
    },
  );

  route(
    scope,
    { method: "POST", url: "/auth/totp", schema: { body: Totp, tags, summary: "Staff login, step 2", ...docs.object } },
    async (req) => {
      const body = req.body as z.infer<typeof Totp>;
      return auth.verifyCode(body.challengeId, body.code, meta(req));
    },
  );

  route(
    scope,
    {
      method: "POST",
      url: "/auth/accept-invite",
      schema: { body: Invite, tags, summary: "Accept a staff invite", ...docs.object },
    },
    async (req) => {
      const body = req.body as z.infer<typeof Invite>;
      return auth.acceptInvite(body.token, body.password);
    },
  );

  route(
    scope,
    { method: "POST", url: "/auth/logout", schema: { tags, summary: "Staff logout", ...docs.noContent } },
    async (req, reply) => {
      const p = await requireStaffPrincipal(req, auth);
      await auth.logout(p.sessionId);
      return reply.status(204).send();
    },
  );

  route(
    scope,
    { method: "GET", url: "/me", schema: { tags, summary: "Current staff member", ...docs.object } },
    async (req) => auth.me((await requireStaffPrincipal(req, auth)).staffId),
  );

  route(
    scope,
    {
      method: "POST",
      url: "/staff/:id/reset-totp",
      schema: { params: IdParam, tags, summary: "Reset a staff member's TOTP (Staff Owner)", ...docs.noContent },
    },
    async (req, reply) => {
      const p = await requireStaffPrincipal(req, auth);
      if (p.role !== "staff_owner") throw new HttpError(403, "forbidden", "Staff Owner only");
      await auth.resetTotp((req.params as z.infer<typeof IdParam>).id);
      return reply.status(204).send();
    },
  );
}
