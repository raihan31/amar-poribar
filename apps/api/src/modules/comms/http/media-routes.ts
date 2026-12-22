import { MediaDownloadSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { mediaDownload, type MediaDownloadDeps } from "../app/media.js";

const params = z.object({ mediaId: z.uuid() });

export function mediaRoutes(app: FastifyInstance, deps: MediaDownloadDeps): void {
  app.get(
    "/v1/media/:mediaId",
    {
      preHandler: app.authenticate,
      schema: { params, response: { 200: MediaDownloadSchema } },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const { mediaId } = parseOr400(params, req.params);
      return mediaDownload(deps, mediaId, req.user.sub);
    },
  );
}
