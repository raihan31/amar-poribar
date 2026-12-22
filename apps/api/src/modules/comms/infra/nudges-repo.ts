import { and, eq } from "drizzle-orm";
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
  await tx.insert(nudges).values(rows);
}

export async function lockRecipientNudge(tx: Tx, nudgeId: string, recipientId: string) {
  const [nudge] = await tx
    .select({
      id: nudges.id,
      familyId: nudges.familyId,
      senderId: nudges.senderId,
      state: nudges.state,
      reply: nudges.reply,
    })
    .from(nudges)
    .where(and(eq(nudges.id, nudgeId), eq(nudges.recipientId, recipientId)))
    .for("update");
  return nudge;
}

type NudgeStateUpdate = Pick<typeof nudges.$inferInsert, "state" | "reply" | "deliveredAt" | "seenAt" | "repliedAt">;

/** Update a row held by lockRecipientNudge in the same transaction. */
export async function updateNudgeState(tx: Tx, nudgeId: string, update: NudgeStateUpdate): Promise<void> {
  await tx.update(nudges).set(update).where(eq(nudges.id, nudgeId));
}
