import type { FastifyInstance } from "fastify";
import type { Db } from "../../../platform/db.js";
import type { StaffAuth } from "../app/staff-auth.js";
import { auditRoutes } from "./audit-routes.js";
import type { FamiliesAdmin } from "../app/families.js";
import type { Health } from "../app/health.js";
import type { StaffAdmin } from "../app/staff.js";
import type { PlansAdmin } from "../app/plans.js";
import { authRoutes } from "./auth-routes.js";
import { createGuards } from "./guards.js";
import { familyActionRoutes } from "./family-action-routes.js";
import type { FamilyActions } from "../app/family-actions.js";
import { familiesRoutes } from "./families-routes.js";
import { privacyRoutes, type PrivacyRoutesDeps } from "./privacy-routes.js";
import { healthRoutes } from "./health-routes.js";
import { staffRoutes } from "./staff-routes.js";
import { plansRoutes } from "./plans-routes.js";
import { overviewRoutes } from "./overview-routes.js";
import type { OverviewService } from "../app/overview.js";

/** Staff API prefix (T-ADM-01). T-ADM-02 adds auth; later tasks add guards and the staff-facing routes to this plugin. */
export const ADMIN_PREFIX = "/admin/v1";

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function adminRoutes(
  app: FastifyInstance,
  auth: StaffAuth,
  db: Db,
  clock: () => Date,
  families: FamiliesAdmin,
  health: Health,
  plans: PlansAdmin,
  overview: OverviewService,
  staff: StaffAdmin,
  privacy?: Omit<PrivacyRoutesDeps, "auth">,
  actions?: FamilyActions,
): void {
  const guards = createGuards({ auth, db, clock });
  void app.register(
    (scope, _opts, done) => {
      authRoutes(scope, auth, guards);
      auditRoutes(scope, auth, db);
      familiesRoutes(scope, auth, families);
      if (actions) familyActionRoutes(scope, { auth, actions, db, clock });
      if (privacy) privacyRoutes(scope, { auth, ...privacy });
      healthRoutes(scope, auth, health);
      plansRoutes(scope, auth, plans);
      overviewRoutes(scope, auth, overview);
      staffRoutes(scope, guards, staff);
      done();
    },
    { prefix: ADMIN_PREFIX },
  );
}
