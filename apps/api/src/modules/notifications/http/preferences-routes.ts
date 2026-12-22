import { UpdateNotificationPreferencesSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import type { Db } from "../../../platform/db.js";
import { parseOr400 } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { docs } from "../../../platform/http/responses.js";
import { readPreferences, updatePreferences } from "../app/preferences.js";

/** `GET` and `PUT /v1/me/notification-preferences` (FR-NOTIF-05). Always scoped to the caller. */
export function preferencesRoutes(app: FastifyInstance, deps: { db: Db; bus: EventBus }): void {
  app.get("/v1/me/notification-preferences", { preHandler: app.authenticate, schema: docs.object }, async (req) =>
    readPreferences(deps.db, req.user.sub),
  );
  app.put("/v1/me/notification-preferences", { preHandler: app.authenticate, schema: docs.object }, async (req) => {
    const userId = req.user.sub;
    const patch = parseOr400(UpdateNotificationPreferencesSchema, req.body);
    const updated = await updatePreferences(deps.db, userId, patch);
    if (patch.hidePresence !== undefined) {
      deps.bus.publishInProcess("notifications.PresencePreferenceChanged.v1", { userId });
    }
    return updated;
  });
}
