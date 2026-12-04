import { createHash } from "node:crypto";
import type { Db } from "../../../platform/db.js";
import { findActivePhraseRow, listActivePhraseRows } from "../infra/phrases-repo.js";

export type PhraseLocale = "bn" | "en";

/** A buzz phrase from the server-side catalogue (FR-NUDGE-01). */
export interface Phrase {
  id: string;
  textBn: string;
  textEn: string;
}

/** One catalogue entry on the wire: `text` is in the requested locale. */
export interface PhraseItem extends Phrase {
  text: string;
}

export interface PhraseCatalogue {
  items: PhraseItem[];
  /** Strong validator over the rows and the locale (clients cache with `If-None-Match`). */
  etag: string;
}

export function phraseText(phrase: Phrase, locale: PhraseLocale): string {
  return locale === "en" ? phrase.textEn : phrase.textBn;
}

/** Active phrases ordered by `sort`. */
export async function listActivePhrases(db: Db): Promise<Phrase[]> {
  const rows = await listActivePhraseRows(db);
  return rows.map(({ id, textBn, textEn }) => ({ id, textBn, textEn }));
}

/** An active phrase by id, or null (the send task maps null to `invalid_request`). */
export async function getPhrase(db: Db, id: string): Promise<Phrase | null> {
  const row = await findActivePhraseRow(db, id);
  return row ? { id: row.id, textBn: row.textBn, textEn: row.textEn } : null;
}

/** The catalogue in one locale with its ETag (a hash of the rows and the locale). */
export async function getPhraseCatalogue(db: Db, locale: PhraseLocale): Promise<PhraseCatalogue> {
  const rows = await listActivePhraseRows(db);
  const items = rows.map(({ id, textBn, textEn }) => ({
    id,
    text: phraseText({ id, textBn, textEn }, locale),
    textBn,
    textEn,
  }));
  const hash = createHash("sha256")
    .update(JSON.stringify({ locale, rows: rows.map((r) => [r.id, r.textBn, r.textEn, r.sort]) }))
    .digest("base64url")
    .slice(0, 27);
  return { items, etag: `"${hash}"` };
}
