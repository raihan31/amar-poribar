import type { FastifyInstance } from "fastify";
import type { ConversationDeps } from "../app/conversations.js";
import { conversationRoutes } from "./conversation-routes.js";

export function commsRoutes(app: FastifyInstance, deps: ConversationDeps): void {
  conversationRoutes(app, deps);
}
