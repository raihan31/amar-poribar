import type { Message, VoiceNotePresign, VoiceNoteUpload } from "@amar-poribar/shared";
import { HttpError, notFound, tooManyRequests } from "../../../platform/errors.js";
import { uuid7 } from "../../../platform/events/uuid7.js";
import { LIMITS } from "../../../platform/rate-limit/limits.js";
import type { ObjectStorage } from "../../../platform/storage/storage.js";
import type { IdentityFacade } from "../../identity/index.js";
import { mediaRepo } from "../infra/media.repo.js";
import { messagesRepo } from "../infra/messages.repo.js";
import { assertMessageQuota, deliverMessage, recordUserMessage, toMessage, type MessageDeps } from "./messages.js";

const VOICE_TYPES = new Set(["audio/mp4", "audio/aac", "audio/webm", "audio/webm;codecs=opus"]);
const RETENTION_MS = 180 * 86_400_000;

export interface VoiceNoteDeps extends MessageDeps {
  storage: ObjectStorage;
  identity: Pick<IdentityFacade, "hasAcceptedVoiceNotes">;
  limits: { maxBytes: number; maxMs: number; expiresSeconds: number };
}

/** Voice notes are stored for playback only. Audio bytes never enter a transcription or AI pipeline. */
export async function presignVoiceNote(
  deps: VoiceNoteDeps,
  conversationId: string,
  ownerId: string,
  input: VoiceNotePresign,
): Promise<VoiceNoteUpload> {
  const { familyId } = await deps.authz.assertConversationMember(conversationId, ownerId);
  await deps.families.requireRole(familyId, ownerId, "viewer", { write: true });
  const { maxBytes, maxMs, expiresSeconds } = deps.limits;
  if (input.bytes > maxBytes || input.durationMs > maxMs) {
    throw new HttpError(413, "media_too_large", "Voice note exceeds the size or duration limit");
  }
  const contentType = input.mime
    .trim()
    .toLowerCase()
    .replace(/\s*;\s*/g, ";");
  if (!VOICE_TYPES.has(contentType)) throw new HttpError(415, "media_type", "Unsupported voice note type");
  if (!(await deps.identity.hasAcceptedVoiceNotes(ownerId))) {
    throw new HttpError(403, "consent_required", "Accept the voice notes notice before uploading");
  }
  const hit = await deps.limiter.hit(`media:${ownerId}:day`, LIMITS.uploadsPerDay);
  if (!hit.allowed) throw tooManyRequests("rate_limited", hit.retryAfterSeconds);

  const now = deps.clock();
  const mediaId = uuid7(now.getTime());
  const partition = now.toISOString().slice(0, 7).replace("-", "/");
  const extension = contentType.startsWith("audio/webm") ? "webm" : "m4a";
  const storageKey = `voice/${familyId}/${partition}/${mediaId}.${extension}`;
  const signed = await deps.storage.presignPut(storageKey, { contentType, maxBytes, expiresSeconds, createOnly: true });
  await mediaRepo.createPending(deps.db, {
    id: mediaId,
    familyId,
    ownerId,
    conversationId,
    clientId: input.clientId,
    kind: "voice",
    status: "pending",
    contentType,
    bytes: input.bytes,
    durationMs: input.durationMs,
    storageKey,
    createdAt: now,
    expiresAt: new Date(now.getTime() + RETENTION_MS),
  });
  return {
    mediaId,
    upload: { ...signed, method: "PUT", expiresAt: new Date(now.getTime() + expiresSeconds * 1_000).toISOString() },
  };
}

type Confirmation = {
  discard: boolean;
} & (
  | { status: 200; message: Message }
  | { status: 201; message: Message; preview: string }
  | { status: 409; code: "upload_mismatch" | "id_taken" }
);

function retryResult(message: Message, ownerId: string, discard: boolean): Confirmation {
  return message.senderId === ownerId && message.kind === "voice"
    ? { status: 200, message, discard }
    : { status: 409, code: "id_taken", discard };
}

export async function confirmVoiceNote(
  deps: VoiceNoteDeps,
  mediaId: string,
  ownerId: string,
  requestedClientId: string,
): Promise<{ status: 200 | 201; message: Message }> {
  const clientId = requestedClientId.toLowerCase();
  const requested = await mediaRepo.findOwnedVoiceUpload(deps.db, mediaId, ownerId);
  if (!requested?.conversationId || requested.clientId !== clientId) throw notFound("Voice note upload not found");
  const conversation = await deps.authz.assertConversationMember(requested.conversationId, ownerId);
  if (conversation.familyId !== requested.familyId) throw notFound("Voice note upload not found");
  await deps.families.requireRole(conversation.familyId, ownerId, "viewer", { write: true });

  const previous = await messagesRepo.findByClientId(deps.db, conversation.id, clientId);
  if (!previous && requested.status === "pending") await assertMessageQuota(deps.limiter, ownerId);

  const result = await deps.db.transaction<Confirmation>(async (tx) => {
    const upload = await mediaRepo.findOwnedVoiceUpload(tx, mediaId, ownerId, true);
    if (!upload) throw notFound("Voice note upload not found");
    const existing = await messagesRepo.findByClientId(tx, conversation.id, clientId);
    if (existing) {
      const discard = upload.status === "pending";
      if (discard) await mediaRepo.markDeleted(tx, mediaId);
      return retryResult(toMessage(existing), ownerId, discard);
    }
    if (upload.status !== "pending") return { status: 409, code: "upload_mismatch", discard: false };

    const object = await deps.storage.head(upload.storageKey);
    if (
      !object ||
      object.bytes < 1 ||
      object.bytes > deps.limits.maxBytes ||
      Math.abs(object.bytes - upload.bytes) * 10 > upload.bytes ||
      object.contentType !== upload.contentType
    ) {
      await mediaRepo.markDeleted(tx, mediaId);
      return { status: 409, code: "upload_mismatch", discard: true };
    }

    const message = await recordUserMessage(deps.bus, tx, conversation, {
      kind: "voice",
      mediaId,
      clientId,
      senderId: ownerId,
      meta: { durationMs: upload.durationMs },
      createdAt: deps.clock(),
    });
    if (message.status === 200) {
      // Different presigns using the same client id can confirm concurrently.
      await mediaRepo.markDeleted(tx, mediaId);
      return retryResult(message.message, ownerId, true);
    }
    await mediaRepo.markReady(tx, mediaId, object.bytes);
    return { ...message, discard: false };
  });

  if (result.discard) {
    await deps.storage.delete(requested.storageKey).catch((error: unknown) => deps.onError(error));
  }
  if (result.status === 409) {
    const message =
      result.code === "id_taken" ? "Message identifier is already in use" : "Voice note upload did not match";
    throw new HttpError(409, result.code, message);
  }
  if (result.status === 201) await deliverMessage(deps, conversation, result.message, result.preview);
  return { status: result.status, message: result.message };
}
