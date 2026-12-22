import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { nudgePhrases } from "../schema.js";

export interface PhraseRow {
  id: string;
  textBn: string;
  textEn: string;
  sort: number;
}

const columns = {
  id: nudgePhrases.id,
  textBn: nudgePhrases.textBn,
  textEn: nudgePhrases.textEn,
  sort: nudgePhrases.sort,
};

/** Active buzz phrases in display order (`sort`, then id for a stable tie-break). */
export function listActivePhraseRows(db: Db): Promise<PhraseRow[]> {
  return db
    .select(columns)
    .from(nudgePhrases)
    .where(eq(nudgePhrases.active, true))
    .orderBy(asc(nudgePhrases.sort), asc(nudgePhrases.id));
}

export async function findActivePhraseRow(db: Db, id: string): Promise<PhraseRow | null> {
  const rows = await db
    .select(columns)
    .from(nudgePhrases)
    .where(and(eq(nudgePhrases.id, id), eq(nudgePhrases.active, true)))
    .limit(1);
  return rows[0] ?? null;
}
