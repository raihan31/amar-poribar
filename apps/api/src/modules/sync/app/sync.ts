import { SyncTransactionSchema, type SyncRequest, type SyncTransaction } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { ClockDriftError } from "../../../platform/hlc.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { LedgerFacade } from "../../ledger/index.js";
import { formatCursor, parseCursor } from "../domain/cursor.js";

/** Rows per page of changes sent to a device. */
export const PAGE = 500;

export interface SyncDeps {
  families: FamiliesFacade;
  ledger: LedgerFacade;
}

export interface SyncResponse {
  cursor: string;
  more: boolean;
  /** True for a request with `cursor = null` (a full download). See the OpenAPI description. */
  snapshot: boolean;
  applied: number;
  rejected: { id: string | null; reason: string }[];
  changes: { transactions: SyncTransaction[] };
}

function assertNoClockDrift(ledger: LedgerFacade, hlcs: string[]): void {
  try {
    ledger.checkClockDrift(hlcs, Date.now());
  } catch (e) {
    if (e instanceof ClockDriftError) {
      throw new HttpError(
        400,
        "clock_drift",
        "This device's clock is too far ahead; fix the date and time, then sync again",
      );
    }
    throw e;
  }
}

/**
 * Exchange HLC changesets with a device (SRS §4.3.1, FR-SYNC-05). Per record, the greater HLC wins,
 * so pushing the same changes twice is harmless and the result matches device-to-device merging.
 */
export async function syncRequest(
  deps: SyncDeps,
  familyId: string,
  userId: string,
  body: SyncRequest,
): Promise<SyncResponse> {
  // Viewers are summary-only (FR-FAM-05): they neither push nor receive individual entries.
  // A suspended family may still pull (read-only); pushing changes answers 423 (FR-FAM-09).
  const { role } = await deps.families.requireRole(familyId, userId, "member", {
    write: body.changes.transactions.length > 0,
  });
  const cursor = parseCursor(body.cursor);
  const fromStart = body.cursor === null || body.cursor === undefined || body.cursor === "";
  // Tombstones older than the cursor may be purged: the device cannot tell what was deleted. Apply nothing.
  const purgedThrough = await deps.ledger.purgedThroughSeq(familyId);
  if (!fromStart && cursor < purgedThrough) {
    throw new HttpError(409, "cursor_too_old", "This device has been offline too long; download everything again", {
      action: "full_resync",
    });
  }

  // Validate each pushed row on its own so one bad row doesn't discard the batch.
  const rejected: SyncResponse["rejected"] = [];
  const incoming: SyncTransaction[] = [];
  for (const raw of body.changes.transactions) {
    const parsed = SyncTransactionSchema.safeParse(raw);
    if (!parsed.success) {
      rejected.push({
        id: typeof (raw as { id?: unknown })?.id === "string" ? (raw as { id: string }).id : null,
        reason: "invalid",
      });
    } else incoming.push(parsed.data);
  }

  assertNoClockDrift(
    deps.ledger,
    incoming.map((r) => r.hlc),
  );

  let applied = 0;
  for (const r of incoming) {
    const result = await deps.ledger.applyRemoteChange(familyId, { userId, role }, r);
    if (result.status === "applied") applied++;
    else if (result.status === "rejected") rejected.push({ id: r.id, reason: result.reason });
  }

  const page = await deps.ledger.listChangesSince(familyId, userId, cursor, PAGE);
  // Once everything is delivered, nothing at or below the purge mark remains, so the cursor may skip past it.
  // Without this a snapshot would hand back a cursor that the very next request rejects as too old.
  const nextSeq = page.more ? page.lastSeq : Math.max(page.lastSeq, purgedThrough);
  return {
    cursor: formatCursor(nextSeq),
    more: page.more,
    snapshot: fromStart,
    applied,
    rejected,
    changes: { transactions: page.rows },
  };
}
