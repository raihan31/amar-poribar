import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError } from "../../../platform/errors.js";

/**
 * Decorates `app.authenticate`: 401 `unauthorized` for a missing or invalid token, for non-access tokens,
 * and for a token whose session is revoked (checked through a 30 second cache).
 */
/** Routes a token with scope `erasure_cancel` may call: cancel, read the profile, log out (FR-PRIV-04). */
const ERASURE_PENDING_ROUTES = new Set(["DELETE /v1/me/erasure", "GET /v1/me", "POST /v1/auth/logout"]);

export function registerAuthenticate(app: FastifyInstance, isSessionRevoked: (sid: string) => Promise<boolean>): void {
  app.decorate("authenticate", async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, "unauthorized", "Missing or invalid token");
    }
    // Staff tokens (aud "admin") never work on family routes (T-ADM-03).
    if ((req.user as { aud?: unknown }).aud === "admin")
      throw new HttpError(401, "unauthorized", "Access token required");
    if (req.user.typ !== "access") throw new HttpError(401, "unauthorized", "Access token required");
    if (!req.user.sid || (await isSessionRevoked(req.user.sid))) {
      throw new HttpError(401, "unauthorized", "Session is no longer valid");
    }
    if (req.user.scope === "erasure_cancel" && !ERASURE_PENDING_ROUTES.has(`${req.method} ${req.routeOptions.url}`)) {
      throw new HttpError(403, "erasure_pending", "Account erasure is pending; cancel it to continue");
    }
  });
}
