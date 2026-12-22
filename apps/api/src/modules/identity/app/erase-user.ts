import type { EventBus } from "../../../platform/events/bus.js";
import type { ErasureRepo } from "./ports.js";

/**
 * Anonymises the user in one transaction: revokes sessions, deletes devices and consents, blanks phone and name,
 * and publishes `identity.UserErased.v1` through the outbox. The row stays (other modules reference `userId`).
 * Idempotent: an already erased user changes nothing and publishes nothing. Returns whether it erased now.
 */
export async function eraseUser(
  deps: { repo: ErasureRepo; bus: EventBus; clock: () => Date },
  userId: string,
): Promise<boolean> {
  const now = deps.clock();
  return deps.repo.eraseInTx(userId, now, async (tx) => {
    await deps.bus.publish(tx, "identity.UserErased.v1", { userId, erasedAt: now.toISOString() });
  });
}
