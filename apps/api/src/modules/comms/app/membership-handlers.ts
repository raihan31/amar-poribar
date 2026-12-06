import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { DomainEvent, PayloadOf } from "../../../platform/events/types.js";
import type { FamiliesFacade } from "../../families/index.js";
import { membershipRepo } from "../infra/membership.repo.js";
import { publishSystemMessageSent } from "./cards.js";

/** Durable handler names (unique per event in the outbox deliveries table), as named in the task list. */
export const MEMBERSHIP_HANDLERS = {
  familyCreated: "comms.family-created",
  memberJoined: "comms.member-joined",
  memberRemoved: "comms.member-removed",
} as const;

export interface MembershipDeps {
  db: Db;
  bus: EventBus;
  /** Membership is re-read when an event is handled, so a late or replayed event never contradicts the truth. */
  families: Pick<FamiliesFacade, "isMember">;
  clock: () => Date;
}

type Event<N extends string> = DomainEvent<N, PayloadOf<N>>;

/** FR-FAM-01, FR-CHAT-01: a new family gets its group conversation ("সবাই") with the owner in it. */
export async function onFamilyCreated(deps: MembershipDeps, event: Event<"families.FamilyCreated.v1">): Promise<void> {
  const { familyId, ownerUserId } = event.payload;
  const ownerStillMember = await deps.families.isMember(familyId, ownerUserId);
  await deps.db.transaction(async (tx) => {
    const groupId = await membershipRepo.ensureGroup(tx, familyId);
    if (ownerStillMember) await membershipRepo.join(tx, groupId, ownerUserId, deps.clock());
  });
}

/**
 * A member joins (or rejoins) the group conversation and a `member_joined` system card is posted. The card's
 * `client_id` is the event id, so a replay adds neither a second membership nor a second card. Direct
 * conversations are created lazily on first use (T-COMM-04).
 */
export async function onMemberJoined(deps: MembershipDeps, event: Event<"families.MemberJoined.v1">): Promise<void> {
  const { familyId, userId } = event.payload;
  // Removed again before this event was handled: the MemberRemoved handler owns the outcome.
  if (!(await deps.families.isMember(familyId, userId))) return;
  const now = deps.clock();
  await deps.db.transaction(async (tx) => {
    const groupId = await membershipRepo.ensureGroup(tx, familyId);
    await membershipRepo.join(tx, groupId, userId, now);
    const cardId = await membershipRepo.insertSystemMessage(tx, {
      conversationId: groupId,
      clientId: event.id,
      meta: { card: "member_joined", userId },
      at: now,
    });
    if (cardId) await publishSystemMessageSent(deps.bus, tx, familyId, groupId, cardId, now);
  });
}

/**
 * Closes every conversation membership of the user in the family. History stays for the others; the removed
 * user fails `assertConversationMember` from now on. Their sockets are dropped by the hub's own
 * `families.MemberRemoved.v1` subscriber (`Hub.closeMember`), so this handler does not close them twice.
 */
export async function onMemberRemoved(deps: MembershipDeps, event: Event<"families.MemberRemoved.v1">): Promise<void> {
  const { familyId, userId } = event.payload;
  // Rejoined before this event was handled: keep the reopened membership.
  if (await deps.families.isMember(familyId, userId)) return;
  await membershipRepo.leaveFamily(deps.db, familyId, userId, deps.clock());
}

/** Subscribes the three handlers on the bus (durable, delivered by the outbox drainer). */
export function registerMembershipHandlers(deps: MembershipDeps): void {
  const { bus } = deps;
  bus.on("families.FamilyCreated.v1", MEMBERSHIP_HANDLERS.familyCreated, (e) => onFamilyCreated(deps, e));
  bus.on("families.MemberJoined.v1", MEMBERSHIP_HANDLERS.memberJoined, (e) => onMemberJoined(deps, e));
  bus.on("families.MemberRemoved.v1", MEMBERSHIP_HANDLERS.memberRemoved, (e) => onMemberRemoved(deps, e));
}
