import type { FastifyInstance } from "fastify";
import type { StaffAuth } from "../app/staff-auth.js";
import { authRoutes } from "./auth-routes.js";
import { privacyRoutes, type PrivacyRoutesDeps } from "./privacy-routes.js";

/** Staff API prefix (T-ADM-01). T-ADM-02 adds auth; later tasks add guards and the staff-facing routes to this plugin. */
export const ADMIN_PREFIX = "/admin/v1";

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function adminRoutes(app: FastifyInstance, auth: StaffAuth, privacy?: Omit<PrivacyRoutesDeps, "auth">): void {
  void app.register(
    (scope, _opts, done) => {
      authRoutes(scope, auth);
      if (privacy) privacyRoutes(scope, { auth, ...privacy });
      done();
    },
    { prefix: ADMIN_PREFIX },
  );
}
