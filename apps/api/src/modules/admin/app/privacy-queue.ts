import { HttpError } from "../../../platform/errors.js";
import type { AdminOk, AdminPrivacyCounts, AdminPrivacyRequest, AdminPrivacyRequestDetail } from "./facade-contract.js";

/** The slice of the privacy facade the queue uses (all `@staff-safe`). */
export interface PrivacyQueueSource {
  listRequestsForAdmin(filter?: {
    status?: string | string[];
    kind?: "export" | "erasure";
    limit?: number;
  }): Promise<AdminPrivacyRequest[]>;
  getRequestForAdmin(id: string): Promise<AdminPrivacyRequestDetail | null>;
  countRequestsForAdmin(): Promise<AdminPrivacyCounts>;
  adminMarkExportOffered(id: string): Promise<AdminOk>;
  adminStartErasure(id: string): Promise<AdminOk>;
  adminReject(id: string, reason: string): Promise<AdminOk>;
}

export interface PrivacyQueueDeps {
  privacy: PrivacyQueueSource;
  /** Family name for the queue row; the name is staff-visible (FR-ADM-04). */
  familyName(familyId: string): Promise<string | null>;
  clock: () => Date;
}

export type QueueStatus = "open" | "done" | "rejected";
export type Severity = "normal" | "warning" | "urgent";
export type StepKey =
  "identity_checked" | "owner_transfer_needed" | "export_offered" | "erase_data" | "confirmation_sent";
export type StepState = "done" | "waiting" | "todo";

export interface QueueItem {
  id: string;
  kind: "export" | "erasure";
  personPhoneMasked: string | null;
  familyName?: string;
  receivedAt: string;
  dueAt: string;
  daysLeft: number;
  severity: Severity;
  step: string;
  status: string;
}

export interface QueueDetail extends QueueItem {
  steps: { key: StepKey; label: string; state: StepState }[];
  graceUntil: string | null;
  graceWaived: boolean;
  rejectedReason: string | null;
}

const DAY_MS = 86_400_000;
const STATUS_FILTER: Record<QueueStatus, string[]> = {
  open: ["open", "in_progress"],
  done: ["done"],
  rejected: ["rejected"],
};
const LABELS: Record<StepKey, string> = {
  identity_checked: "Identity checked",
  owner_transfer_needed: "Owner transfer",
  export_offered: "Data export offered",
  erase_data: "Erase data",
  confirmation_sent: "Confirmation sent",
};

export function daysLeftOf(dueAt: Date, now: Date): number {
  return Math.ceil((dueAt.getTime() - now.getTime()) / DAY_MS);
}
/** `urgent` at 5 days or fewer, `warning` at 10 or fewer (FR-ADM-05); closed requests are `normal`. */
export function severityOf(daysLeft: number, status: string): Severity {
  if (status === "done" || status === "rejected" || status === "cancelled") return "normal";
  return daysLeft <= 5 ? "urgent" : daysLeft <= 10 ? "warning" : "normal";
}

export function createPrivacyQueue(deps: PrivacyQueueDeps) {
  async function toItem(r: AdminPrivacyRequest): Promise<QueueItem> {
    const daysLeft = daysLeftOf(r.dueAt, deps.clock());
    const name = r.familyIds[0] ? await deps.familyName(r.familyIds[0]) : null;
    return {
      id: r.requestId,
      kind: r.kind,
      personPhoneMasked: r.personPhoneMasked,
      ...(name ? { familyName: name } : {}),
      receivedAt: r.requestedAt.toISOString(),
      dueAt: r.dueAt.toISOString(),
      daysLeft,
      severity: severityOf(daysLeft, r.status),
      step: r.step,
      status: r.status,
    };
  }

  function stepsOf(r: AdminPrivacyRequestDetail): QueueDetail["steps"] {
    const now = deps.clock();
    const finished = r.status === "done";
    const offered = r.exportOffered || finished;
    const graceOver = r.graceWaived || !r.graceUntil || r.graceUntil.getTime() <= now.getTime();
    const erase: StepState = finished
      ? "done"
      : r.status === "in_progress"
        ? "waiting"
        : r.status === "open" && !graceOver
          ? "waiting"
          : "todo";
    const make = (key: StepKey, state: StepState) => ({ key, label: LABELS[key], state });
    if (r.kind === "export") {
      return [
        make("identity_checked", "done"),
        make("export_offered", offered ? "done" : "waiting"),
        make("confirmation_sent", finished ? "done" : "todo"),
      ];
    }
    return [
      make("identity_checked", "done"),
      // A request exists only after the owner rule passed, so this check is always resolved.
      make("owner_transfer_needed", "done"),
      make("export_offered", offered ? "done" : "todo"),
      make("erase_data", erase),
      make("confirmation_sent", finished ? "done" : "todo"),
    ];
  }

  async function load(id: string): Promise<AdminPrivacyRequestDetail> {
    const r = await deps.privacy.getRequestForAdmin(id);
    if (!r) throw new HttpError(404, "not_found", "Request not found");
    return r;
  }

  return {
    async list(filter: { status?: QueueStatus; kind?: "export" | "erasure" }) {
      const rows = await deps.privacy.listRequestsForAdmin({
        status: STATUS_FILTER[filter.status ?? "open"],
        ...(filter.kind ? { kind: filter.kind } : {}),
        limit: 200,
      });
      const items = await Promise.all(rows.map(toItem));
      // Most urgent first within the open queue.
      if ((filter.status ?? "open") === "open") items.sort((a, b) => a.daysLeft - b.daysLeft);
      return { items, counts: await deps.privacy.countRequestsForAdmin() };
    },
    async detail(id: string): Promise<QueueDetail> {
      const r = await load(id);
      return {
        ...(await toItem(r)),
        steps: stepsOf(r),
        graceUntil: r.graceUntil?.toISOString() ?? null,
        graceWaived: r.graceWaived,
        rejectedReason: r.rejectedReason,
      };
    },
    /** Only `export_offered` and `erase_data` are manual steps; the others follow from the request itself. */
    async advance(id: string, step: StepKey): Promise<QueueDetail> {
      const r = await load(id);
      if (step === "export_offered") {
        await deps.privacy.adminMarkExportOffered(id);
      } else if (step === "erase_data") {
        if (r.kind !== "erasure") throw new HttpError(409, "step_not_allowed", "Only erasure requests erase data");
        await deps.privacy.adminStartErasure(id);
      } else {
        throw new HttpError(409, "step_not_allowed", `Step ${step} cannot be advanced by staff`);
      }
      return this.detail(id);
    },
    async reject(id: string, reason: string): Promise<QueueDetail> {
      await load(id);
      await deps.privacy.adminReject(id, reason);
      return this.detail(id);
    },
  };
}
export type PrivacyQueue = ReturnType<typeof createPrivacyQueue>;
