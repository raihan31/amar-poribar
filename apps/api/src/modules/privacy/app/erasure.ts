import type { FastifyBaseLogger } from "fastify";
import { HttpError, notFound } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { EraseReport, PrivacyHooks } from "../../../platform/privacy-hooks.js";
import {
  ERASURE_EXECUTE_LIMIT_MS,
  ERASURE_GRACE_MS,
  ERASURE_RETRY_WINDOW_MS,
  transition,
} from "../domain/erasure-machine.js";
import { erasureRepo } from "../infra/erasure-repo.js";
import type { RequestRow } from "../infra/export-repo.js";

export const ERASURE_SWEEP_JOB = "privacy.erasure-sweep";
export const ERASURE_RETRY_JOB = "privacy.erase-retry";
/** One erase hook may take this long before it counts as timed out; 5 minutes unless a test shortens it. */
export const ERASE_HOOK_TIMEOUT_MS = 5 * 60_000;

/** The slice of the identity facade erasure needs. */
export interface ErasureIdentity {
  getUserWithPhone(id: string): Promise<{ phone: string } | null>;
  disableUser(userId: string): Promise<void>;
  enableUser(userId: string): Promise<void>;
}
/** The slice of the families facade erasure needs (ownership rule, FR-FAM-07). */
export interface ErasureFamilies {
  ownedFamiliesForErasure(userId: string): Promise<{
    blocking: { id: string; name: string }[];
    solo: { id: string; name: string }[];
  }>;
}

export interface ErasureDeps {
  db: Db;
  bus: EventBus;
  hooks: PrivacyHooks;
  identity: ErasureIdentity;
  families: ErasureFamilies;
  clock: () => Date;
  logger?: FastifyBaseLogger;
  hookTimeoutMs?: number;
}

/**
 * `POST /v1/me/erasure`: checks the last three phone digits and the owner rule, creates the request (30 days of
 * grace), disables the user and publishes `privacy.ErasureRequested.v1`.
 */
export async function requestErasure(
  deps: ErasureDeps,
  userId: string,
  confirmLast3: string,
  opts: { waiveGrace?: boolean; confirmLast3Again?: string } = {},
) {
  const user = await deps.identity.getUserWithPhone(userId);
  if (!user) throw new HttpError(401, "unauthorized", "User not found");
  if (confirmLast3 !== user.phone.slice(-3)) {
    throw new HttpError(400, "confirm_mismatch", "The digits do not match your phone number");
  }
  // Waiving the grace period needs the digits typed a second time (T-ADM-09 step 4); only the user can do this.
  if (opts.waiveGrace && opts.confirmLast3Again !== user.phone.slice(-3)) {
    throw new HttpError(400, "confirm_mismatch", "Type the last 3 digits twice to waive the grace period");
  }
  if (await erasureRepo.liveOf(deps.db, userId)) {
    throw new HttpError(409, "erasure_in_progress", "An erasure request is already open");
  }
  const owned = await deps.families.ownedFamiliesForErasure(userId);
  if (owned.blocking.length > 0) {
    throw new HttpError(
      409,
      "owner_transfer_needed",
      "Transfer ownership of your family before deleting your account",
      {
        families: owned.blocking,
      },
    );
  }
  const now = deps.clock();
  const graceUntil = new Date(now.getTime() + ERASURE_GRACE_MS);
  const row = await deps.db.transaction(async (tx) => {
    const created = await erasureRepo.create(tx, {
      userId,
      now,
      graceUntil,
      // Families with no other member go with the user; the families erase hook deletes them (T-PRIV-04).
      meta: { scheduledFamilyIds: owned.solo.map((f) => f.id), ...(opts.waiveGrace ? { graceWaived: true } : {}) },
    });
    if (!created) throw new HttpError(409, "erasure_in_progress", "An erasure request is already open");
    await deps.bus.publish(tx, "privacy.ErasureRequested.v1", {
      userId,
      requestId: created.id,
      graceUntil: graceUntil.toISOString(),
    });
    return created;
  });
  try {
    await deps.identity.disableUser(userId);
  } catch (e) {
    await erasureRepo.cancel(deps.db, userId, now);
    throw e;
  }
  return {
    requestId: row.id,
    status: row.status,
    step: row.step,
    graceUntil: graceUntil.toISOString(),
    dueAt: row.dueAt.toISOString(),
  };
}

/** `DELETE /v1/me/erasure`: `requested -> cancelled` during the grace period, then the user is enabled again. */
export async function cancelErasure(deps: ErasureDeps, userId: string) {
  const live = await erasureRepo.liveOf(deps.db, userId);
  if (!live) throw notFound("no erasure request is open");
  if (live.status !== "open") throw new HttpError(409, "erasure_in_progress", "Erasure is already running");
  transition("requested", "cancel");
  const row = await erasureRepo.cancel(deps.db, userId, deps.clock());
  if (!row) throw new HttpError(409, "erasure_in_progress", "Erasure is already running");
  await deps.identity.enableUser(userId);
  return { requestId: row.id, status: row.status };
}

/** Module whose erase hook runs after all others (see `runHooks`). */
const LAST_MODULE = "identity";

class HookTimeout extends Error {}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new HookTimeout()), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

const modulesOf = (deps: ErasureDeps) => deps.hooks.eraseHooks().map((h) => h.module);

/**
 * A module reports it finished erasing the user (called by event handlers and by the sweep itself); the counts are
 * kept in `privacy.erase_progress`. Completes the request when every registered module is done.
 */
export async function reportEraseDone(
  deps: ErasureDeps,
  requestId: string,
  module: string,
  report: EraseReport,
): Promise<void> {
  await erasureRepo.upsertProgress(deps.db, { requestId, module, status: "done", report, now: deps.clock() });
  const req = await erasureRepo.find(deps.db, requestId);
  if (req?.status === "in_progress") await finalize(deps, req);
}

/** Runs the erase hooks of every module that has not yet reported done. Failures are recorded, not thrown. */
async function runHooks(deps: ErasureDeps, req: RequestRow, only?: ReadonlySet<string>): Promise<void> {
  const done = new Set(
    (await erasureRepo.progressOf(deps.db, req.id)).filter((p) => p.status === "done").map((p) => p.module),
  );
  const todo = deps.hooks.eraseHooks().filter((h) => !done.has(h.module) && (!only || only.has(h.module)));
  const timeoutMs = deps.hookTimeoutMs ?? ERASE_HOOK_TIMEOUT_MS;
  const runOne = async (h: (typeof todo)[number]) => {
    const now = deps.clock();
    try {
      const report = await withTimeout(
        Promise.resolve().then(() => h.fn(req.userId, { requestId: req.id, now })),
        timeoutMs,
      );
      await erasureRepo.upsertProgress(deps.db, {
        requestId: req.id,
        module: h.module,
        status: "done",
        report: report ?? {},
        now: deps.clock(),
      });
    } catch (e) {
      deps.logger?.warn(
        { requestId: req.id, module: h.module, timeout: e instanceof HookTimeout },
        "privacy erase hook failed",
      );
      await erasureRepo.upsertProgress(deps.db, {
        requestId: req.id,
        module: h.module,
        status: "failed",
        report: {},
        now: deps.clock(),
      });
    }
  };
  // The identity hook anonymises the phone other modules still need (families invites sent to it), so it runs
  // last, and only once every other module has reported done (T-PRIV-04).
  await Promise.all(todo.filter((h) => h.module !== LAST_MODULE).map(runOne));
  const last = todo.find((h) => h.module === LAST_MODULE);
  if (!last) return;
  const progress = await erasureRepo.progressOf(deps.db, req.id);
  const doneNow = new Set(progress.filter((p) => p.status === "done").map((p) => p.module));
  if (modulesOf(deps).every((m) => m === LAST_MODULE || doneNow.has(m))) await runOne(last);
}

/** Marks the request done once all modules reported, or after the 6 hour limit (slow modules go to the retry job). */
async function finalize(deps: ErasureDeps, req: RequestRow): Promise<boolean> {
  const progress = await erasureRepo.progressOf(deps.db, req.id);
  const doneModules = new Set(progress.filter((p) => p.status === "done").map((p) => p.module));
  const missing = modulesOf(deps).filter((m) => !doneModules.has(m));
  const now = deps.clock();
  const since = new Date(((req.meta ?? {}) as { executingSince?: string }).executingSince ?? req.requestedAt);
  if (missing.length > 0 && now.getTime() - since.getTime() < ERASURE_EXECUTE_LIMIT_MS) return false;
  transition("executing", "complete");
  const report = Object.fromEntries(progress.filter((p) => p.status === "done").map((p) => [p.module, p.report]));
  const finished = await erasureRepo.finish(deps.db, req.id, now, { report, timedOutModules: missing });
  if (finished && missing.length > 0) {
    deps.logger?.warn({ requestId: req.id, missing }, "privacy erasure finished with modules still pending");
  }
  return finished;
}

/** Job `privacy.erasure-sweep` (hourly): starts every request whose grace period is over, then runs the hooks. */
export async function runErasureSweep(deps: ErasureDeps): Promise<number> {
  const now = deps.clock();
  let started = 0;
  for (;;) {
    const batch = await erasureRepo.dueForSweep(deps.db, now, 20);
    let progressed = 0;
    for (const req of batch) {
      const claimed = await deps.db.transaction(async (tx) => {
        transition("requested", "start");
        if (!(await erasureRepo.start(tx, req.id, now))) return false;
        // The identity module anonymises its rows in its own hook; the event lets other modules react (T-PRIV-04).
        await deps.bus.publish(tx, "identity.UserErased.v1", { userId: req.userId, requestId: req.id });
        return true;
      });
      if (!claimed) continue;
      progressed++;
      started++;
      const fresh = (await erasureRepo.find(deps.db, req.id))!;
      await runHooks(deps, fresh);
      await finalize(deps, fresh);
    }
    if (progressed === 0 || batch.length < 20) return started;
  }
}

/**
 * Staff trigger (T-ADM-09): starts one open erasure now and runs its hooks. The caller checks the grace rule;
 * returns false when the request was no longer open.
 */
export async function startErasureNow(deps: ErasureDeps, requestId: string): Promise<boolean> {
  const now = deps.clock();
  const claimed = await deps.db.transaction(async (tx) => {
    transition("requested", "start");
    const req = await erasureRepo.find(tx, requestId);
    if (!req || !(await erasureRepo.start(tx, requestId, now))) return false;
    await deps.bus.publish(tx, "identity.UserErased.v1", { userId: req.userId, requestId });
    return true;
  });
  if (!claimed) return false;
  const fresh = (await erasureRepo.find(deps.db, requestId))!;
  await runHooks(deps, fresh);
  await finalize(deps, fresh);
  return true;
}

/**
 * Job `privacy.erase-retry` (every 30 minutes): re-runs hooks that did not finish for requests still executing,
 * and for requests marked done with slow modules, for up to 24 hours after execution started; after that the
 * request is flagged (`meta.flagged`) and logged as an error for system health.
 */
export async function runEraseRetry(deps: ErasureDeps): Promise<number> {
  let retried = 0;
  for (const req of await erasureRepo.inProgress(deps.db, 50)) {
    await runHooks(deps, req);
    await finalize(deps, req);
    retried++;
  }
  for (const req of await erasureRepo.withTimedOutModules(deps.db, 50)) {
    const meta = (req.meta ?? {}) as { executingSince?: string; timedOutModules?: string[]; flagged?: boolean };
    const since = new Date(meta.executingSince ?? req.requestedAt);
    const pending = new Set(meta.timedOutModules ?? []);
    if (deps.clock().getTime() - since.getTime() >= ERASURE_RETRY_WINDOW_MS) {
      if (!meta.flagged) {
        await erasureRepo.mergeMeta(deps.db, req.id, { flagged: true });
        deps.logger?.error(
          { requestId: req.id, modules: [...pending] },
          "privacy erasure flagged: modules never finished",
        );
      }
      continue;
    }
    await runHooks(deps, req, pending);
    const progress = await erasureRepo.progressOf(deps.db, req.id);
    const doneNow = new Set(progress.filter((p) => p.status === "done").map((p) => p.module));
    const still = [...pending].filter((m) => !doneNow.has(m));
    const report = Object.fromEntries(progress.filter((p) => p.status === "done").map((p) => [p.module, p.report]));
    await erasureRepo.mergeMeta(deps.db, req.id, { report, timedOutModules: still });
    retried++;
  }
  return retried;
}
