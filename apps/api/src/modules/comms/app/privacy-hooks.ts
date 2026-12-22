import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { EraseReport, PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { UserErasedSchema } from "../../identity/index.js";
import { eraseCommsRecords, listSentForExport } from "../infra/privacy.repo.js";

interface CommsPrivacyDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
}

export async function exportUserData(db: Db, userId: string) {
  const { sent, sentNudges } = await listSentForExport(db, userId);
  return {
    messages: sent.map(({ conversationId, createdAt, kind, body, deletedAt, mediaId, durationMs }) => ({
      conversationId,
      createdAt: createdAt.toISOString(),
      kind,
      body: deletedAt ? null : body,
      ...(!deletedAt && mediaId ? { mediaId, durationMs } : {}),
    })),
    nudges: sentNudges.map((nudge) => ({ ...nudge, createdAt: nudge.createdAt.toISOString() })),
  };
}

export async function eraseUser(
  deps: CommsPrivacyDeps,
  userId: string,
  now = deps.clock(),
  scrubOutbox = false,
): Promise<EraseReport> {
  return deps.db.transaction(async (tx) => {
    const { ownedMedia, report } = await eraseCommsRecords(tx, userId, now, scrubOutbox);
    for (const payload of ownedMedia) {
      await deps.bus.publish(tx, "comms.MessageMediaDeletionRequested.v1", payload, {
        familyId: payload.familyId,
        occurredAt: now,
      });
    }
    return report;
  });
}

export function registerCommsPrivacyHooks(deps: CommsPrivacyDeps, hooks: PrivacyHooks): void {
  hooks.registerExportHook("comms", async (userId) => ({
    name: "comms",
    files: [
      {
        path: "comms/chat.json",
        contentType: "application/json",
        body: JSON.stringify(await exportUserData(deps.db, userId), null, 2),
      },
    ],
  }));
  hooks.registerEraseHook("comms", (userId, ctx) => eraseUser(deps, userId, ctx.now, true));
  deps.bus.on("identity.UserErased.v1", "comms.erase", async ({ payload, occurredAt }) => {
    const { userId, erasedAt } = UserErasedSchema.parse(payload);
    await eraseUser(deps, userId, erasedAt ? new Date(erasedAt) : occurredAt);
  });
}
