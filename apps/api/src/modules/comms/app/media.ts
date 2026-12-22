import type { MediaDownload } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { notFound } from "../../../platform/errors.js";
import { clampGetExpiry, type ObjectStorage } from "../../../platform/storage/storage.js";
import { mediaRepo } from "../infra/media.repo.js";
import type { CommsAuthz } from "./authz.js";

export interface MediaDownloadDeps {
  db: Db;
  authz: Pick<CommsAuthz, "assertConversationMember">;
  storage: Pick<ObjectStorage, "presignGet">;
  clock: () => Date;
  expiresSeconds: number;
}

export async function mediaDownload(deps: MediaDownloadDeps, mediaId: string, userId: string): Promise<MediaDownload> {
  const attachment = await mediaRepo.findDownload(deps.db, mediaId, deps.clock());
  if (!attachment) throw notFound("Media not found");
  const conversation = await deps.authz.assertConversationMember(attachment.conversationId, userId);
  if (conversation.familyId !== attachment.familyId) throw notFound("Media not found");

  const now = deps.clock();
  const remainingSeconds = Math.floor((attachment.expiresAt.getTime() - now.getTime()) / 1_000);
  if (remainingSeconds < 1) throw notFound("Media not found");
  const expiresSeconds = Math.min(clampGetExpiry(deps.expiresSeconds), remainingSeconds);
  return {
    url: await deps.storage.presignGet(attachment.storageKey, { expiresSeconds }),
    expiresAt: new Date(now.getTime() + expiresSeconds * 1_000).toISOString(),
    contentType: attachment.contentType,
    bytes: attachment.bytes,
    durationMs: attachment.durationMs,
  };
}
