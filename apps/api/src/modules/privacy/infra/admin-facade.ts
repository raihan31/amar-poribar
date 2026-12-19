import { and, desc, eq, inArray } from "drizzle-orm";
import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import { requests } from "../schema.js";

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
  };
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

export function createPrivacyAdmin(deps: AdminPrivacyDeps) {
  async function liveRequest(id: string) {
    const [row] = await deps.db.select().from(requests).where(eq(requests.id, id));
    if (!row) throw new HttpError(404, "not_found", "Request not found");
    if (!LIVE.includes(row.status)) throw new HttpError(409, "request_closed", "The request is already closed");
    return row;
  }
  return {
    async listRequestsForAdmin(
      filter: { status?: string; kind?: "export" | "erasure"; limit?: number } = {},
    ): Promise<AdminPrivacyRequest[]> {
      const conds = [];
      if (filter.status) conds.push(eq(requests.status, filter.status));
      if (filter.kind) conds.push(eq(requests.kind, filter.kind));
      const rows = await deps.db
        .select()
        .from(requests)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(requests.requestedAt))
        .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
      return Promise.all(
        rows.map(async (r) => {
          const u = await deps.identity.getUserBasics(r.userId);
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
          };
        }),
      );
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
    async adminReject(requestId: string, reason: string): Promise<AdminOk> {
      await liveRequest(requestId);
      await deps.db
        .update(requests)
        .set({ status: "rejected", step: "rejected", rejectedReason: reason, completedAt: deps.clock() })
        .where(and(eq(requests.id, requestId), inArray(requests.status, LIVE)));
      return { ok: true };
    },
  };
}
