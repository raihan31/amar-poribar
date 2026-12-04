import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { getPhraseCatalogue } from "../app/phrases.js";

const PhraseQuery = z.object({ locale: z.enum(["bn", "en"]).default("bn") });

/** Whether an `If-None-Match` header matches the current ETag (list form, weak form and `*` included). */
function matches(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const values = (Array.isArray(header) ? header.join(",") : header).split(",").map((v) => v.trim());
  return values.some((v) => v === "*" || v === etag || v === `W/${etag}`);
}

/** `GET /v1/nudge-phrases?locale=bn|en`: the buzz phrase catalogue for any signed-in user (FR-NUDGE-01). */
export function phraseRoutes(app: FastifyInstance, deps: { db: Db }): void {
  app.get("/v1/nudge-phrases", { preHandler: app.authenticate, schema: docs.object }, async (req, reply) => {
    const { locale } = parseOr400(PhraseQuery, req.query);
    const { items, etag } = await getPhraseCatalogue(deps.db, locale);
    reply.header("Cache-Control", "private, max-age=3600").header("ETag", etag);
    if (matches(req.headers["if-none-match"], etag)) return reply.code(304).send();
    return { items };
  });
}
