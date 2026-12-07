import {
  MessageSchema,
  VoiceNoteConfirmSchema,
  VoiceNotePresignSchema,
  VoiceNoteUploadSchema,
} from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { confirmVoiceNote, presignVoiceNote, type VoiceNoteDeps } from "../app/voice-notes.js";

const conversation = z.object({ conversationId: z.uuid() });
const media = z.object({ mediaId: z.uuid() });

export function voiceNoteRoutes(app: FastifyInstance, deps: VoiceNoteDeps): void {
  app.post(
    "/v1/conversations/:conversationId/voice-notes",
    {
      preHandler: app.authenticate,
      schema: { params: conversation, body: VoiceNotePresignSchema, response: { 201: VoiceNoteUploadSchema } },
    },
    async (req, reply) => {
      const { conversationId } = parseOr400(conversation, req.params);
      const input = parseOr400(VoiceNotePresignSchema, req.body);
      const result = await presignVoiceNote(deps, conversationId, req.user.sub, input);
      return reply.header("Cache-Control", "no-store").code(201).send(result);
    },
  );
  app.post(
    "/v1/voice-notes/:mediaId/confirm",
    {
      preHandler: app.authenticate,
      schema: { params: media, body: VoiceNoteConfirmSchema, response: { 200: MessageSchema, 201: MessageSchema } },
    },
    async (req, reply) => {
      const { mediaId } = parseOr400(media, req.params);
      const { clientId } = parseOr400(VoiceNoteConfirmSchema, req.body);
      const result = await confirmVoiceNote(deps, mediaId, req.user.sub, clientId);
      return reply.code(result.status).send(result.message);
    },
  );
}
