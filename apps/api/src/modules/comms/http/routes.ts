import type { FastifyInstance } from "fastify";
import type { Db } from "../../../platform/db.js";
import type { CommsAuthz } from "../app/authz.js";

export interface CommsRouteDeps {
  db: Db;
  authz: CommsAuthz;
  clock: () => Date;
}

/**
 * REST routes of comms (`/v1/conversations…`, `/v1/families/:familyId/nudges…`). Every route authorises with
 * `deps.authz` first. The routes themselves arrive with the chat, buzz and media tasks (T-COMM-04 onwards).
 */
export function commsRoutes(app: FastifyInstance, deps: CommsRouteDeps): void {
  void app;
  void deps;
}
