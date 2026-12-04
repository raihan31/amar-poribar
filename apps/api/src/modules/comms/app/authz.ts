import type { Db } from "../../../platform/db.js";
import { notFound } from "../../../platform/errors.js";
import type { FamiliesFacade } from "../../families/index.js";
import { conversationsRepo, type ConversationRef } from "../infra/conversations.repo.js";

export type { ConversationRef };

export interface AuthzDeps {
  db: Db;
  families: Pick<FamiliesFacade, "isMember">;
}

export interface CommsAuthz {
  /** 404 `not_found` unless the user is a member of the family right now (non-members never learn it exists). */
  assertFamilyMember(familyId: string, userId: string): Promise<void>;
  /**
   * 404 `not_found` unless the user is a current member (not left) of the conversation and still a member
   * of its family. Returns the conversation.
   */
  assertConversationMember(conversationId: string, userId: string): Promise<ConversationRef>;
}

/** Authorisation shared by REST routes and socket frames; it reads membership at call time, never a cache. */
export function createAuthz({ db, families }: AuthzDeps): CommsAuthz {
  const assertFamilyMember = async (familyId: string, userId: string) => {
    if (!(await families.isMember(familyId, userId))) throw notFound("Family not found");
  };
  return {
    assertFamilyMember,
    async assertConversationMember(conversationId, userId) {
      const conversation = await conversationsRepo.findForMember(db, conversationId, userId);
      if (!conversation) throw notFound("Conversation not found");
      // A removed family member keeps no access even if a membership row was not yet closed.
      if (!(await families.isMember(conversation.familyId, userId))) throw notFound("Conversation not found");
      return conversation;
    },
  };
}
