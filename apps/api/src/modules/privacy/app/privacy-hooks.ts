import type { Db } from "../../../platform/db.js";
import { storageKeys } from "../../../platform/storage/keys.js";
import type { ObjectStorage } from "../../../platform/storage/storage.js";
import { exportRepo } from "../infra/export-repo.js";
import type { PrivacyHooks } from "./export-registry.js";

/**
 * The privacy module's own hooks: the export lists the user's privacy requests; erasure deletes their export
 * archives (the request rows stay as the record of the request, FR-PRIV-05; they hold no personal content).
 */
export function registerPrivacyHooks(hooks: PrivacyHooks, deps: { db: Db; storage: ObjectStorage }): void {
  hooks.registerExportHook("privacy", async (userId) => {
    const rows = await exportRepo.requestsOf(deps.db, userId);
    const body = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      requestedAt: r.requestedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
    }));
    return {
      name: "privacy",
      files: [{ path: "privacy/requests.json", contentType: "application/json", body: JSON.stringify(body, null, 2) }],
    };
  });
  hooks.registerEraseHook("privacy", async (userId) => {
    const rows = await exportRepo.deleteFilesOf(deps.db, userId);
    const objects = await deps.storage.deleteMany(storageKeys.userPrefix(userId));
    return { deleted: { export_files: rows, export_objects: objects } };
  });
}
