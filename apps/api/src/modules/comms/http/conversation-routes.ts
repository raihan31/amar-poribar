import { ConversationListSchema, ConversationSchema, OpenDirectConversationSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { listConversations, openDirectConversation, type ConversationDeps } from "../app/conversations.js";

const path = "/v1/families/:familyId/conversations";
const params = z.object({ familyId: z.uuid() });

export function conversationRoutes(app: FastifyInstance, deps: ConversationDeps): void {
  app.get(
    path,
    { preHandler: app.authenticate, schema: { params, response: { 200: ConversationListSchema } } },
    (req) => {
      const { familyId } = parseOr400(params, req.params);
      return listConversations(deps, familyId, req.user.sub);
    },
  );
  app.post(
    path,
    {
      preHandler: app.authenticate,
      schema: { params, body: OpenDirectConversationSchema, response: { 200: ConversationSchema } },
    },
    (req) => {
      const { familyId } = parseOr400(params, req.params);
      const { withUserId } = parseOr400(OpenDirectConversationSchema, req.body);
      return openDirectConversation(deps, familyId, req.user.sub, withUserId);
    },
  );
}
