import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import type { StaffAdmin } from "../app/staff.js";
import { staffOf, type Guards } from "./guards.js";

const Reason = z.string().trim().min(10).max(500);
const IdParam = z.object({ id: z.uuid() });
const Role = z.enum(["staff_owner", "support", "read_only"]);
const Invite = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: Role,
  reason: Reason,
});
const Patch = z
  .object({ role: Role.optional(), disabled: z.boolean().optional(), reason: Reason })
  .refine((b) => b.role !== undefined || b.disabled !== undefined, { message: "role or disabled is required" });
const ReasonBody = z.object({ reason: Reason });

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function staffRoutes(scope: FastifyInstance, guards: Guards, staff: StaffAdmin): void {
  const tags = ["admin-staff"];
  const preHandler = guards.requirePermission("staff.manage");

  route(
    scope,
    {
      method: "GET",
      url: "/staff",
      preHandler,
      schema: { tags, summary: "Staff and permission matrix (G3)", ...docs.object },
    },
    async () => staff.list(),
  );

  route(
    scope,
    {
      method: "POST",
      url: "/staff/invites",
      preHandler,
      schema: { body: Invite, tags, summary: "Invite a staff member by email", ...docs.object },
    },
    async (req, reply) => {
      const body = req.body as z.infer<typeof Invite>;
      const res = await staff.invite(staffOf(req).staffId, body, req.id);
      return reply.status(201).send(res);
    },
  );

  route(
    scope,
    {
      method: "PATCH",
      url: "/staff/:id",
      preHandler,
      schema: { params: IdParam, body: Patch, tags, summary: "Change role or disable a staff member", ...docs.object },
    },
    async (req) => {
      const { id } = req.params as z.infer<typeof IdParam>;
      return staff.update(staffOf(req).staffId, id, req.body as z.infer<typeof Patch>, req.id);
    },
  );

  route(
    scope,
    {
      method: "POST",
      url: "/staff/:id/reset-totp",
      preHandler,
      schema: { params: IdParam, body: ReasonBody, tags, summary: "Reset a staff member's TOTP", ...docs.noContent },
    },
    async (req, reply) => {
      const { id } = req.params as z.infer<typeof IdParam>;
      await staff.resetTotp(staffOf(req).staffId, id, (req.body as z.infer<typeof ReasonBody>).reason, req.id);
      return reply.status(204).send();
    },
  );

  route(
    scope,
    {
      method: "POST",
      url: "/staff/:id/unlock",
      preHandler,
      schema: { params: IdParam, body: ReasonBody, tags, summary: "Unlock a locked staff account", ...docs.noContent },
    },
    async (req, reply) => {
      const { id } = req.params as z.infer<typeof IdParam>;
      await staff.unlock(staffOf(req).staffId, id, (req.body as z.infer<typeof ReasonBody>).reason, req.id);
      return reply.status(204).send();
    },
  );
}
