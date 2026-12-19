import type { ErasureRepo } from "./ports.js";

/** Flags the user as having asked for erasure (FR-PRIV-04); no-op for an erased user. */
export async function markErasureRequested(repo: ErasureRepo, userId: string, at: Date): Promise<void> {
  await repo.markRequested(userId, at);
}

/** Clears the erasure flag during the grace period; no-op for an erased user. */
export async function cancelErasure(repo: ErasureRepo, userId: string): Promise<void> {
  await repo.cancel(userId);
}
