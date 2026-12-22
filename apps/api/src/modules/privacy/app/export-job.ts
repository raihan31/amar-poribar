import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../../platform/db.js";
import { conflict, notFound, tooManyRequests } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { Jobs } from "../../../platform/jobs/jobs.js";
import type { Limiter } from "../../../platform/rate-limit/limiter.js";
import { LIMITS } from "../../../platform/rate-limit/limits.js";
import { storageKeys } from "../../../platform/storage/keys.js";
import type { ObjectStorage } from "../../../platform/storage/storage.js";
import { exportRepo } from "../infra/export-repo.js";
import { buildZip } from "../infra/zip.js";
import { collectSections, layoutArchive, type PrivacyHooks } from "./export-registry.js";

export const EXPORT_JOB = "privacy.export";
const DAY_MS = 24 * 3600_000;
/** PDPO: a request is answered within 30 days (FR-PRIV-03). */
export const REQUEST_DUE_MS = 30 * DAY_MS;
/** The archive and its link live 7 days (FR-PRIV-03). */
export const EXPORT_FILE_TTL_MS = 7 * DAY_MS;
/** Requested lifetime of a download URL; the storage port caps presigned GETs (`MAX_GET_EXPIRES_SECONDS`). */
export const DOWNLOAD_URL_SECONDS = 600;
/** Delay before the one automatic re-run for failed hooks. */
export const RETRY_DELAY_SECONDS = 600;

export interface ExportDeps {
  db: Db;
  bus: EventBus;
  jobs: Jobs;
  storage: ObjectStorage;
  limiter: Limiter;
  hooks: PrivacyHooks;
  clock: () => Date;
  logger?: FastifyBaseLogger;
  /** Per-hook timeout; 60 s unless a test shortens it. */
  hookTimeoutMs?: number;
}

export interface ExportJobData {
  requestId: string;
  /** The single automatic re-run after some hooks failed. */
  retry?: boolean;
}

/** `POST /v1/me/export`: one open export per user, 3 requests a day. */
export async function requestExport(deps: ExportDeps, userId: string) {
  const hit = await deps.limiter.hit(`privacy-export:u:${userId}`, LIMITS.exportsPerDay);
  if (!hit.allowed) throw tooManyRequests("rate_limited", hit.retryAfterSeconds);
  const now = deps.clock();
  const row = await exportRepo.createRequest(deps.db, userId, now, new Date(now.getTime() + REQUEST_DUE_MS));
  if (!row) throw conflict("export_in_progress", "an export is already being prepared");
  await deps.jobs.send(EXPORT_JOB, { requestId: row.id } satisfies ExportJobData, { singletonKey: row.id });
  return { requestId: row.id, status: "open" as const, dueAt: row.dueAt.toISOString() };
}

/**
 * Job `privacy.export`: calls every export hook, writes the ZIP to `export/{userId}/{requestId}.zip`, records the
 * file (7 days), marks the request done and publishes `privacy.ExportReady.v1`. Failed hooks are listed in
 * `meta.failedHooks` and trigger one automatic re-run that replaces the archive. Idempotent per request.
 */
export async function runExport(deps: ExportDeps, data: ExportJobData): Promise<void> {
  const req = await exportRepo.findRequest(deps.db, data.requestId);
  if (!req) return;
  const meta = (req.meta ?? {}) as { failedHooks?: string[]; retried?: boolean };
  if (data.retry) {
    if (req.status !== "done" || meta.retried || !meta.failedHooks?.length) return;
  } else {
    if (req.status !== "open" && req.status !== "in_progress") return;
    await exportRepo.setProgress(deps.db, req.id, "in_progress", "building");
  }

  const results = await collectSections(deps.hooks, req.userId, { timeoutMs: deps.hookTimeoutMs });
  const now = deps.clock();
  const { entries, manifest, failedModules } = layoutArchive(req.id, now, results);
  const zip = buildZip(entries);
  const key = storageKeys.export(req.userId, req.id);
  await deps.storage.putObject(key, zip, "application/zip");
  const expiresAt = new Date(now.getTime() + EXPORT_FILE_TTL_MS);

  await deps.db.transaction(async (tx) => {
    await exportRepo.replaceFile(tx, { requestId: req.id, storageKey: key, bytes: zip.length, expiresAt, now });
    await exportRepo.finish(tx, req.id, now, {
      failedHooks: failedModules,
      fileCount: manifest.files.length,
      bytes: zip.length,
      ...(data.retry ? { retried: true } : {}),
    });
    if (!data.retry) {
      await deps.bus.publish(tx, "privacy.ExportReady.v1", {
        userId: req.userId,
        requestId: req.id,
        downloadAvailableUntil: expiresAt.toISOString(),
      });
    }
  });
  if (failedModules.length > 0) deps.logger?.warn({ requestId: req.id, failedModules }, "privacy.export hooks failed");

  if (!data.retry && failedModules.length > 0) {
    await deps.jobs.send(EXPORT_JOB, { requestId: req.id, retry: true } satisfies ExportJobData, {
      startAfter: RETRY_DELAY_SECONDS,
      singletonKey: `${req.id}:retry`,
    });
  }
}

/** `GET /v1/me/export/:requestId`: only the requester sees it; a fresh short-lived URL on every call. */
export async function exportStatus(deps: Pick<ExportDeps, "db" | "storage" | "clock">, userId: string, id: string) {
  const req = await exportRepo.findRequest(deps.db, id);
  if (!req || req.userId !== userId) throw notFound("export request not found");
  const base = { status: req.status, step: req.step, dueAt: req.dueAt.toISOString() };
  if (req.status !== "done") return base;
  const file = await exportRepo.fileFor(deps.db, req.id);
  if (!file || file.expiresAt.getTime() <= deps.clock().getTime()) return base;
  const downloadUrl = await deps.storage.presignGet(file.storageKey, {
    expiresSeconds: DOWNLOAD_URL_SECONDS,
    downloadName: `amar-poribar-export-${req.requestedAt.toISOString().slice(0, 10)}.zip`,
  });
  return { ...base, downloadUrl, expiresAt: file.expiresAt.toISOString() };
}

/** Job `privacy.export-cleanup` (daily): deletes archives whose 7 days have passed. Returns the number removed. */
export async function cleanupExpiredExports(deps: Pick<ExportDeps, "db" | "storage" | "clock">): Promise<number> {
  let removed = 0;
  for (;;) {
    const batch = await exportRepo.expiredFiles(deps.db, deps.clock(), 200);
    if (batch.length === 0) return removed;
    for (const f of batch) await deps.storage.delete(f.storageKey);
    await exportRepo.removeFiles(deps.db, batch);
    removed += batch.length;
  }
}
