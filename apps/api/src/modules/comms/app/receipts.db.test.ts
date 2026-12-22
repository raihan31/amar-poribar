import { randomUUID } from "node:crypto";
import type { Message, MessagePage } from "@amar-poribar/shared";
import { describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../tests/support/app-test.js";
import { addMember, connect, memberId, send, withChat } from "../../../../tests/support/comms-test.js";

describe("chat receipts", () => {
  it("moves the read pointer only forward and returns receipts only to the message sender", async () => {
    await withChat(async ({ t, owner, familyId, conversationId, url }) => {
      const reader = await t.login("01811111111");
      const readerId = await memberId(t, reader);
      await addMember(t, owner, reader, familyId);
      await t.drain();
      const messageIds: string[] = [];
      for (const text of ["First", "Second", "Third"]) {
        const res = await send(t, owner, url, text);
        expect(res.statusCode).toBe(201);
        messageIds.push(res.json<Message>().id);
      }
      messageIds.sort();
      const read = (upTo: string) =>
        t.app.inject({
          method: "POST",
          url: `/v1/conversations/${conversationId}/read`,
          headers: t.as(reader),
          payload: { upTo },
        });
      for (const id of [messageIds[1]!, messageIds[0]!]) {
        const res = await read(id);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ lastReadMessageId: messageIds[1] });
      }
      expect((await read(randomUUID())).statusCode).toBe(404);
      const own = (await t.app.inject({ url, headers: t.as(owner) })).json<MessagePage>().items;
      const sentByOwner = own.filter((message) => messageIds.includes(message.id));
      expect(sentByOwner).toHaveLength(messageIds.length);
      expect(
        own.filter((message) => !messageIds.includes(message.id)).every((message) => message.receipts === undefined),
      ).toBe(true);
      for (const message of sentByOwner) {
        expect(message.receipts).toEqual(
          message.id === messageIds[2]
            ? []
            : [
                {
                  userId: readerId,
                  readAt: FIXED_NOW.toISOString(),
                },
              ],
        );
      }
      const other = (await t.app.inject({ url, headers: t.as(reader) })).json<MessagePage>().items;
      expect(other.every((message) => message.receipts === undefined && message.delivered === undefined)).toBe(true);
    });
  });

  it("relays the same receipt for WebSocket updates and records live message delivery when acked", async () => {
    await withChat(async ({ t, sql, owner, familyId, conversationId, url }) => {
      const reader = await t.login("01811111112");
      const readerId = await memberId(t, reader);
      await addMember(t, owner, reader, familyId);
      await t.drain();
      const address = await t.app.listen({ port: 0 });
      const author = await connect(address, owner, familyId);
      try {
        const peer = await connect(address, reader, familyId);
        try {
          const res = await send(t, owner, url, "On the live socket");
          expect(res.statusCode).toBe(201);
          const { id } = res.json<Message>();
          await vi.waitFor(() =>
            expect(peer.frames).toContainEqual(
              expect.objectContaining({
                t: "msg",
                message: expect.objectContaining({ id }),
              }),
            ),
          );
          const delivery = peer.frames.find((frame) => frame.t === "msg")!;
          peer.socket.send(JSON.stringify({ t: "ack", id: delivery.id, ts: FIXED_NOW.toISOString() }));
          await vi.waitFor(async () =>
            expect(
              await sql`select message_id, user_id from comms.message_delivery
            where message_id = ${id}`,
            ).toEqual([{ message_id: id, user_id: readerId }]),
          );
          const listed = (await t.app.inject({ url, headers: t.as(owner) })).json<MessagePage>();
          expect(listed.items[0]).toMatchObject({ delivered: true, receipts: [] });

          const command = randomUUID();
          peer.socket.send(
            JSON.stringify({
              t: "msg.read",
              id: command,
              ts: FIXED_NOW.toISOString(),
              conversationId,
              upTo: id,
            }),
          );
          await vi.waitFor(() =>
            expect(author.frames).toContainEqual(
              expect.objectContaining({
                t: "msg.receipt",
                conversationId,
                userId: readerId,
                upTo: id,
              }),
            ),
          );
          await vi.waitFor(() =>
            expect(peer.frames).toContainEqual(expect.objectContaining({ t: "ack", id: command })),
          );
          expect(peer.frames.some((frame) => frame.t === "msg.receipt")).toBe(false);
        } finally {
          peer.socket.terminate();
        }
      } finally {
        author.socket.terminate();
      }
    });
  });
});
