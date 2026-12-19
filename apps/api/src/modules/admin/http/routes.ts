import type { FastifyInstance } from "fastify";

/** Staff API prefix (T-ADM-01). Later tasks add auth, guards and the staff-facing routes to this plugin. */
export const ADMIN_PREFIX = "/admin/v1";

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function adminRoutes(app: FastifyInstance): void {
  void app.register(
    (scope, _opts, done) => {
      // Routes are added by T-ADM-02 onwards.
      void scope;
      done();
    },
    { prefix: ADMIN_PREFIX },
  );
}
