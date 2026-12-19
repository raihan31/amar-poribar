import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Role } from "@amar-poribar/shared";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { confirmAttachment, presignAttachment, removeAttachment } from "../app/attachments.js";
import type { LedgerDeps } from "../app/deps.js";

type TxnParams = { Params: { familyId: string; txnId: string } };

const PresignSchema = z.object({ contentType: z.string().min(1).max(100), bytes: z.number().int().positive() });
const ConfirmSchema = z.object({ key: z.string().min(1).max(300) });

export function attachmentRoutes(app: FastifyInstance, deps: LedgerDeps) {
  const opts = { preHandler: app.authenticate };
  const base = "/v1/families/:familyId/transactions/:txnId/attachment";
  const who = (req: { params: { familyId: string; txnId: string }; user: { sub: string } }, role: Role) => ({
    familyId: req.params.familyId,
    txnId: req.params.txnId,
    userId: req.user.sub,
    role,
  });

  app.post<TxnParams>(base, { ...opts, schema: docs.object }, async (req) => {
    const { role } = await deps.families.requireRole(req.params.familyId, req.user.sub, "member", { write: true });
    const a = who(req, role);
    return presignAttachment(deps, { ...a, ...parseOr400(PresignSchema, req.body) });
  });

  app.post<TxnParams>(`${base}/confirm`, { ...opts, schema: docs.object }, async (req) => {
    const { role } = await deps.families.requireRole(req.params.familyId, req.user.sub, "member", { write: true });
    const a = who(req, role);
    return confirmAttachment(deps, { ...a, ...parseOr400(ConfirmSchema, req.body) });
  });

  app.delete<TxnParams>(base, { ...opts, schema: docs.noContent }, async (req, reply) => {
    const { role } = await deps.families.requireRole(req.params.familyId, req.user.sub, "member", { write: true });
    await removeAttachment(deps, who(req, role));
    return reply.status(204).send();
  });
}
