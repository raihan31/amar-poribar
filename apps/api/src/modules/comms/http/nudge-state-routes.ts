import { ApiErrorSchema, NudgeReplySchema, NudgeStateResponseSchema, type NudgeReply } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { changeNudgeState, type NudgeStateDeps } from "../app/nudge-states.js";

const Params = z.object({ nudgeId: z.uuid() });
type NudgeParams = { Params: z.infer<typeof Params> };
const schema = { params: Params, response: { 200: NudgeStateResponseSchema, "4xx": ApiErrorSchema } };

export function nudgeStateRoutes(app: FastifyInstance, deps: NudgeStateDeps): void {
  for (const state of ["delivered", "seen"] as const) {
    app.post<NudgeParams>(`/v1/nudges/:nudgeId/${state}`, { onRequest: app.authenticate, schema }, (req) =>
      changeNudgeState(deps, req.params.nudgeId, req.user.sub, { state }),
    );
  }
  app.post<NudgeParams & { Body: { reply: NudgeReply } }>(
    "/v1/nudges/:nudgeId/reply",
    { onRequest: app.authenticate, schema: { ...schema, body: NudgeReplySchema } },
    (req) => changeNudgeState(deps, req.params.nudgeId, req.user.sub, { state: "replied", reply: req.body.reply }),
  );
}
