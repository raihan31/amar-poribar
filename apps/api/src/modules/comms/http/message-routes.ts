import { MessageListQuerySchema, MessagePageSchema, MessageSchema, SendMessageSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { listMessages, sendMessage, type MessageDeps } from "../app/messages.js";

const path = "/v1/conversations/:conversationId/messages";
const params = z.object({ conversationId: z.uuid() });

export function messageRoutes(app: FastifyInstance, deps: MessageDeps): void {
  app.get(
    path,
    {
      preHandler: app.authenticate,
      schema: { params, querystring: MessageListQuerySchema, response: { 200: MessagePageSchema } },
    },
    async (req) => {
      const { conversationId } = parseOr400(params, req.params);
      return listMessages(deps, conversationId, req.user.sub, parseOr400(MessageListQuerySchema, req.query));
    },
  );
  app.post(
    path,
    {
      preHandler: app.authenticate,
      schema: { params, body: SendMessageSchema, response: { 200: MessageSchema, 201: MessageSchema } },
    },
    async (req, reply) => {
      const { conversationId } = parseOr400(params, req.params);
      const result = await sendMessage(deps, conversationId, req.user.sub, parseOr400(SendMessageSchema, req.body));
      return reply.code(result.status).send(result.message);
    },
  );
}
