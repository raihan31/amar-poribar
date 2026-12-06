import { randomUUID } from "node:crypto";
import type { Message } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { addMember, connect, memberId, send, withChat } from "../../../../tests/support/comms-test.js";

describe("communications suspension", () => {
  it("blocks communications writes and call invitations while family chat stays readable", async () => {
    await withChat(async ({ t, owner, familyId, url, sql }) => {
      const member = await t.login("01811111001");
      const withUserId = await memberId(t, member);
      await addMember(t, owner, member, familyId);
      await t.drain();
      const sent = await send(t, owner, url, "Read-only chat history");
      expect(sent.statusCode).toBe(201);
      const messageId = sent.json<Message>().id;
      const address = await t.app.listen({ port: 0 });
      const author = await connect(address, owner, familyId);
      try {
        await sql`update families.families set status='suspended' where id = ${familyId}`;
        const headers = t.as(owner);
        const writes = [
          { method: "POST", url, payload: { id: randomUUID(), body: "Send denied" } },
          {
            method: "POST",
            url: `/v1/families/${familyId}/nudges`,
            payload: { phraseId: "come_eat", recipientIds: [withUserId] },
          },
          { method: "POST", url: `/v1/families/${familyId}/conversations`, payload: { withUserId } },
          { method: "DELETE", url: `/v1/messages/${messageId}` },
        ] as const;
        for (const request of writes) {
          const response = await t.app.inject({ ...request, headers });
          expect(response.statusCode, request.url).toBe(423);
          expect(response.json(), request.url).toMatchObject({ error: { code: "family_suspended" } });
        }
        const id = randomUUID();
        author.socket.send(JSON.stringify({ t: "call.invite", id, ts: FIXED_NOW.toISOString(), callId: randomUUID() }));
        await vi.waitFor(() =>
          expect(author.frames).toContainEqual(
            expect.objectContaining({
              t: "err",
              id,
              code: "family_suspended",
            }),
          ),
        );
        expect((await t.app.inject({ url, headers })).statusCode).toBe(200);
        expect((await t.app.inject({ url: `/v1/families/${familyId}/conversations`, headers })).statusCode).toBe(200);
      } finally {
        author.socket.terminate();
      }
    });
  });
});
