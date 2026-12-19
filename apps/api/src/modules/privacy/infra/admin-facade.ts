import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import { eraseProgress, requests } from "../schema.js";

/** A privacy request as staff see it: masked person data, status and dates. Never export contents (DEC-18). */
export interface AdminPrivacyRequest {
  requestId: string;
  kind: "export" | "erasure";
  status: string;
  step: string;
  requestedAt: Date;
  dueAt: Date;
  completedAt: Date | null;
  personInitials: string;
  personPhoneMasked: string | null;
  rejectedReason: string | null;
  /** End of the 30 day grace period (erasure only). */
  graceUntil: Date | null;
  /** True when the user asked to waive the grace period (only the user can set it, T-ADM-09). */
  graceWaived: boolean;
  /** Families scheduled for deletion with the user (ids only; the admin app resolves the names). */
  familyIds: string[];
  exportOffered: boolean;
}

export interface AdminPrivacyRequestDetail extends AdminPrivacyRequest {
  /** Counts-free module progress of the erase hooks. */
  eraseProgress: { module: string; status: string }[];
}

export interface AdminPrivacyCounts {
  open: number;
  done: number;
  rejected: number;
}

export interface AdminOk {
  ok: true;
}

export interface AdminPrivacyDeps {
  db: Db;
  clock: () => Date;
  identity: {
    getUserBasics(id: string): Promise<{ name: string | null; phone: string | null } | null>;
    maskPhone(phone: string): string;
    /** Lifts the erasure mark when staff reject an erasure request. */
    enableUser?(userId: string): Promise<void>;
  };
  /** Sends the user a notice (SMS template); absent in tests that do not care. */
  notify?(userId: string, text: string): Promise<void>;
  /** Starts the erasure now (the sweep path), after the grace check. */
  startErasure?(requestId: string): Promise<boolean>;
}

const LIVE = ["open", "in_progress"];

export function initialsOf(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return (
    parts
      .slice(0, 2)
      .map((p) => [...p][0]!.toUpperCase())
      .join("") || "?"
  );
}

type RequestRow = typeof requests.$inferSelect;

export const REJECT_SMS = (reason: string) =>
  `আপনার গোপনীয়তা অনুরোধটি গ্রহণ করা যায়নি। কারণ: ${reason}. Your privacy request could not be accepted. Reason: ${reason}`;

export function createPrivacyAdmin(deps: AdminPrivacyDeps) {
  async function present(r: RequestRow): Promise<AdminPrivacyRequest> {
    const u = await deps.identity.getUserBasics(r.userId);
    const meta = (r.meta ?? {}) as { graceWaived?: boolean; scheduledFamilyIds?: string[]; exportOffered?: boolean };
    return {
      requestId: r.id,
      kind: r.kind as "export" | "erasure",
      status: r.status,
      step: r.step,
      requestedAt: r.requestedAt,
      dueAt: r.dueAt,
      completedAt: r.completedAt,
      personInitials: initialsOf(u?.name ?? null),
      personPhoneMasked: u?.phone ? deps.identity.maskPhone(u.phone) : null,
      rejectedReason: r.rejectedReason,
      graceUntil: r.graceUntil,
      graceWaived: meta.graceWaived === true,
      familyIds: meta.scheduledFamilyIds ?? [],
      exportOffered: meta.exportOffered === true,
    };
  }
  async function liveRequest(id: string) {
    const [row] = await deps.db.select().from(requests).where(eq(requests.id, id));
    if (!row) throw new HttpError(404, "not_found", "Request not found");
    if (!LIVE.includes(row.status)) throw new HttpError(409, "request_closed", "The request is already closed");
    return row;
  }
  return {
    async listRequestsForAdmin(
      filter: { status?: string | string[]; kind?: "export" | "erasure"; limit?: number } = {},
    ): Promise<AdminPrivacyRequest[]> {
      const conds = [];
      if (filter.status)
        conds.push(
          Array.isArray(filter.status) ? inArray(requests.status, filter.status) : eq(requests.status, filter.status),
        );
      if (filter.kind) conds.push(eq(requests.kind, filter.kind));
      const rows = await deps.db
        .select()
        .from(requests)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(requests.requestedAt))
        .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
      return Promise.all(rows.map(present));
    },
    /** Records the manual step staff completed; the automatic export and erasure jobs do the work itself. */
    async adminAdvance(requestId: string, step: string): Promise<AdminOk> {
      await liveRequest(requestId);
      await deps.db
        .update(requests)
        .set({ status: "in_progress", step })
        .where(and(eq(requests.id, requestId), inArray(requests.status, LIVE)));
      return { ok: true };
    },
    async getRequestForAdmin(requestId: string): Promise<AdminPrivacyRequestDetail | null> {
      const [row] = await deps.db.select().from(requests).where(eq(requests.id, requestId));
      if (!row) return null;
      const progress = await deps.db
        .select({ module: eraseProgress.module, status: eraseProgress.status })
        .from(eraseProgress)
        .where(eq(eraseProgress.requestId, requestId))
        .orderBy(asc(eraseProgress.module));
      return { ...(await present(row)), eraseProgress: progress };
    },
    async countRequestsForAdmin(): Promise<AdminPrivacyCounts> {
      const rows = await deps.db
        .select({ status: requests.status, n: count() })
        .from(requests)
        .groupBy(requests.status);
      const n = (...st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + r.n, 0);
      return { open: n("open", "in_progress"), done: n("done"), rejected: n("rejected") };
    },
    /** Staff marked that the data export was offered to the person. */
    async adminMarkExportOffered(requestId: string): Promise<AdminOk> {
      await liveRequest(requestId);
      await deps.db
        .update(requests)
        .set({ meta: sql`${requests.meta} || '{"exportOffered":true}'::jsonb` })
        .where(and(eq(requests.id, requestId), inArray(requests.status, LIVE)));
      return { ok: true };
    },
    /** Runs the erasure now. Refused during the grace period unless the user waived it (FR-PRIV-04). */
    async adminStartErasure(requestId: string): Promise<AdminOk> {
      const row = await liveRequest(requestId);
      if (row.kind !== "erasure") throw new HttpError(409, "not_erasure", "Only erasure requests can be executed");
      if (row.status !== "open") throw new HttpError(409, "erasure_in_progress", "Erasure is already running");
      const waived = ((row.meta ?? {}) as { graceWaived?: boolean }).graceWaived === true;
      const graceOver = !row.graceUntil || row.graceUntil.getTime() <= deps.clock().getTime();
      if (!waived && !graceOver) {
        throw new HttpError(
          409,
          "grace_period_running",
          "The grace period has not ended and the user did not waive it",
        );
      }
      if (!deps.startErasure) throw new HttpError(503, "unavailable", "Erasure is not available");
      if (!(await deps.startErasure(requestId))) throw new HttpError(409, "erasure_in_progress", "Already started");
      return { ok: true };
    },
    async adminReject(requestId: string, reason: string): Promise<AdminOk> {
      const live = await liveRequest(requestId);
      if (live.kind === "erasure" && live.status !== "open") {
        throw new HttpError(409, "erasure_in_progress", "Erasure is already running");
      }
      await deps.db
        .update(requests)
        .set({ status: "rejected", step: "rejected", rejectedReason: reason, completedAt: deps.clock() })
        .where(and(eq(requests.id, requestId), inArray(requests.status, LIVE)));
      if (live.kind === "erasure") await deps.identity.enableUser?.(live.userId);
      await deps.notify?.(live.userId, REJECT_SMS(reason));
      return { ok: true };
    },
  };
}
