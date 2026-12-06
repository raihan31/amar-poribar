import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { nudges } from "../schema.js";

export interface NewNudgeRow {
  id: string;
  familyId: string;
  senderId: string;
  recipientId: string;
  phraseId: string;
  intensity: string;
  source: string;
  sourceRef: string | null;
  createdAt: Date;
}

/** Inserts the buzzes of one send (state `sent`). */
export async function insertNudges(tx: Tx, rows: NewNudgeRow[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(nudges).values(rows.map((r) => ({ ...r, state: "sent" })));
}

/** `sent → delivered` for buzzes handed to a live socket; a buzz already further along is left alone. */
export async function markDelivered(db: Db, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(nudges)
    .set({ state: "delivered", deliveredAt: at })
    .where(and(inArray(nudges.id, ids), eq(nudges.state, "sent")));
}
