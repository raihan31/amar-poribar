import { and, eq } from "drizzle-orm";
import { media } from "../schema.js";
import type { Executor } from "./conversations.repo.js";

export const mediaRepo = {
  async createPending(x: Executor, input: typeof media.$inferInsert): Promise<void> {
    await x.insert(media).values(input);
  },

  async findOwnedVoiceUpload(x: Executor, id: string, ownerId: string, lock = false) {
    const query = x
      .select()
      .from(media)
      .where(and(eq(media.id, id), eq(media.ownerId, ownerId), eq(media.kind, "voice")));
    const [row] = await (lock ? query.for("update") : query);
    return row;
  },

  async markReady(x: Executor, id: string, bytes: number): Promise<void> {
    await x.update(media).set({ status: "ready", bytes }).where(eq(media.id, id));
  },

  async markDeleted(x: Executor, id: string): Promise<void> {
    await x.update(media).set({ status: "deleted" }).where(eq(media.id, id));
  },
};
