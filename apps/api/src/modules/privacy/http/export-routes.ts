import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { exportStatus, requestExport, type ExportDeps } from "../app/export-job.js";

/** `POST /v1/me/export` and `GET /v1/me/export/:requestId` (FR-PRIV-03, screen F7). */
export function exportRoutes(app: FastifyInstance, deps: ExportDeps): void {
  const auth = { preHandler: app.authenticate };
  app.post("/v1/me/export", { ...auth, schema: docs.object }, async (req, reply) => {
    const out = await requestExport(deps, req.user.sub);
    return reply.code(202).send(out);
  });
  app.get("/v1/me/export/:requestId", { ...auth, schema: docs.object }, async (req) => {
    const { requestId } = parseOr400(z.object({ requestId: z.string().uuid() }), req.params);
    return exportStatus(deps, req.user.sub, requestId);
  });
}
