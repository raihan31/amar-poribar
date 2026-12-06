import { randomUUID } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { withChat } from "../../../../tests/support/comms-test.js";
import type { CommsFacade } from "../index.js";
import { getCommsCounts } from "./staff-counts.js";

describe("staff-safe communications counts", () => {
  it("returns only numeric family counts for the thirty-day window", async () => {
    await withChat(async ({ db, sql, familyId, conversationId, ownerId }) => {
      const time = FIXED_NOW.toISOString();
      const twoMonthsAgo = new Date(FIXED_NOW.getTime() - 61 * 24 * 60 * 60 * 1_000).toISOString();
      const otherFamilyId = randomUUID();
      const otherConversationId = randomUUID();
      await sql`insert into comms.conversations (id, family_id, kind) values (${otherConversationId}, ${otherFamilyId}, 'group')`;
      await sql`insert into comms.messages (id, client_id, conversation_id, sender_id, kind, body, created_at)
        values (${randomUUID()}, ${randomUUID()}, ${conversationId}, ${ownerId}, 'text', 'Current', ${time}),
               (${randomUUID()}, ${randomUUID()}, ${conversationId}, ${ownerId}, 'voice', null, ${time}),
               (${randomUUID()}, ${randomUUID()}, ${conversationId}, ${ownerId}, 'voice', null, ${twoMonthsAgo}),
               (${randomUUID()}, ${randomUUID()}, ${otherConversationId}, ${ownerId}, 'text', 'Other family', ${time})`;
      await sql`insert into comms.call_sessions (id, family_id, initiator_id, started_at)
        values (${randomUUID()}, ${familyId}, ${ownerId}, ${time}),
               (${randomUUID()}, ${familyId}, ${ownerId}, ${twoMonthsAgo}),
               (${randomUUID()}, ${otherFamilyId}, ${ownerId}, ${time})`;
      await sql`insert into comms.media (id, family_id, kind, storage_key, content_type, bytes, owner_id, status, expires_at)
        values (${randomUUID()}, ${familyId}, 'voice', 'key1', 'audio/aac', 200, ${ownerId}, 'ready', now()),
               (${randomUUID()}, ${familyId}, 'voice', 'key2', 'audio/aac', 300, ${ownerId}, 'ready', now()),
               (${randomUUID()}, ${familyId}, 'voice', 'key3', 'audio/aac', 400, ${ownerId}, 'pending', now()),
               (${randomUUID()}, ${otherFamilyId}, 'voice', 'key4', 'audio/aac', 500, ${ownerId}, 'ready', now())`;
      const counts = await getCommsCounts(db, familyId, FIXED_NOW);
      expect(counts).toEqual({
        conversations: 1,
        messagesLast30d: 2,
        voiceNotesLast30d: 1,
        callsLast30d: 1,
        mediaBytes: 500,
      });
      type StaffResponse = Awaited<ReturnType<CommsFacade["getCommsCounts"]>>;
      expectTypeOf(counts).toEqualTypeOf<StaffResponse>();
      expectTypeOf<StaffResponse[keyof StaffResponse]>().toEqualTypeOf<number>();
    });
  });
});
