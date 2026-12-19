import { Readable } from "node:stream";
import { HttpError } from "../../../platform/errors.js";
import { currentDhakaMonth, monthRange, monthsBetween } from "../../../platform/time/month.js";
import { csvRow, dhakaStamp, paisaToDecimal } from "../domain/csv.js";
import type { ReportingDeps } from "./deps.js";

/** Existing columns first; `Source` and `Split group` are appended so current consumers keep working. */
const HEADER = [
  "Date",
  "Type",
  "Amount (BDT)",
  "Fee (BDT)",
  "Category",
  "Category (বাংলা)",
  "Account",
  "Counterparty",
  "TrxID",
  "Note",
  "Source",
  "Split group",
];

export const EXPORT_PAGE_SIZE = 1000;

/**
 * FR-REP-04: CSV for a month or a range of months, streamed in pages of 1,000 rows (oldest first, keyset cursor).
 * Other members' private entries are excluded (FR-TXN-05). Validation runs before the stream is returned.
 */
export async function exportCsv(
  deps: Pick<ReportingDeps, "ledger">,
  familyId: string,
  userId: string,
  query: { from?: string | undefined; to?: string | undefined; month?: string | undefined },
): Promise<{ filename: string; stream: Readable }> {
  const from = query.from ?? query.month ?? currentDhakaMonth();
  const to = query.to ?? query.month ?? from;
  if (to < from) throw new HttpError(400, "invalid_request", "`to` must not be before `from`");
  if (monthsBetween(from, to).length > 24) throw new HttpError(400, "invalid_request", "Range is limited to 24 months");

  const start = monthRange(from).start;
  const end = monthRange(to).end;
  const [categories, accounts] = await Promise.all([
    deps.ledger.listCategories(familyId, { includeHidden: true }),
    deps.ledger.listAccounts(familyId, { includeArchived: true }),
  ]);
  const cat = new Map(categories.map((c) => [c.id, c]));
  const acc = new Map(accounts.map((a) => [a.id, a.name]));

  async function* chunks(): AsyncGenerator<string> {
    // BOM so Excel reads the Bangla text as UTF-8.
    yield "﻿" + csvRow(HEADER) + "\r\n";
    let after: { occurredAt: Date; id: string } | undefined;
    for (;;) {
      const page = await deps.ledger.listVisibleTransactions(
        familyId,
        { userId },
        { start, end, limit: EXPORT_PAGE_SIZE, order: "asc", after },
      );
      let out = "";
      for (const r of page) {
        const c = r.categoryId ? cat.get(r.categoryId) : undefined;
        out +=
          csvRow([
            dhakaStamp(r.occurredAt),
            r.type,
            paisaToDecimal(r.amountPaisa),
            paisaToDecimal(r.feePaisa),
            c?.nameEn,
            c?.nameBn,
            r.accountId ? acc.get(r.accountId) : undefined,
            r.counterparty,
            r.trxId,
            r.note,
            r.source,
            r.splitGroupId,
          ]) + "\r\n";
      }
      if (out) yield out;
      const last = page[page.length - 1];
      if (page.length < EXPORT_PAGE_SIZE || !last) return;
      after = { occurredAt: last.occurredAt, id: last.id };
    }
  }

  const name = from === to ? from : `${from}_to_${to}`;
  return { filename: `amar-poribar-${name}.csv`, stream: Readable.from(chunks()) };
}
