import type { FastifyInstance } from "fastify";
import { ReferenceBundleSchema } from "@amar-poribar/shared";
import { buildReferenceBundle, type ReferenceDeps } from "../app/reference-bundle.js";

/** True when any entry of an `If-None-Match` header names `etag` (weak comparison). */
function matches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const strip = (t: string) => t.trim().replace(/^W\//, "");
  return header.split(",").some((t) => t.trim() === "*" || strip(t) === strip(etag));
}

export function referenceRoute(app: FastifyInstance, deps: ReferenceDeps) {
  app.get<{ Params: { familyId: string } }>(
    "/v1/families/:familyId/sync/reference",
    {
      preHandler: app.authenticate,
      schema: { response: { 200: ReferenceBundleSchema } },
    },
    async (req, reply) => {
      const bundle = await buildReferenceBundle(deps, req.params.familyId, req.user.sub);
      void reply.header("ETag", bundle.etag).header("Cache-Control", "private, no-cache");
      if (matches(req.headers["if-none-match"], bundle.etag)) return reply.status(304).send();
      return bundle;
    },
  );
}
