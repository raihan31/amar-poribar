import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { deleteMessage, type DeleteMessageDeps } from "../app/delete-message.js";
import { markRead } from "../app/receipts.js";

const conversationParams = z.object({ conversationId: z.uuid() });
const messageParams = z.object({ messageId: z.uuid() });
const readBody = z.object({ upTo: z.uuid() });
const readResponse = z.object({ lastReadMessageId: z.uuid() });

export function receiptRoutes(app: FastifyInstance, deps: DeleteMessageDeps): void {
  app.post(
    "/v1/conversations/:conversationId/read",
    {
      preHandler: app.authenticate,
      schema: { params: conversationParams, body: readBody, response: { 200: readResponse } },
    },
    async (req) => {
      const { conversationId } = parseOr400(conversationParams, req.params);
      const { upTo } = parseOr400(readBody, req.body);
      return markRead(deps, conversationId, req.user.sub, upTo);
    },
  );
  app.delete(
    "/v1/messages/:messageId",
    {
      preHandler: app.authenticate,
      schema: { params: messageParams, response: { 204: z.null() } },
    },
    async (req, reply) => {
      const { messageId } = parseOr400(messageParams, req.params);
      await deleteMessage(deps, messageId, req.user.sub);
      return reply.code(204).send();
    },
  );
}
