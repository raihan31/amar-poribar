import { http, HttpResponse } from "msw";
import { server } from "@/mocks/server";
import {
  MAX_TRIES,
  chatOutbox,
  enqueueMessage,
  flushChatOutbox,
  resetChatOutbox,
  retryMessage,
  uuidv7,
  type OutgoingMessage,
} from "./outbox";

const base = { familyId: "f1", conversationId: "c1", senderId: "u1" };

beforeEach(() => resetChatOutbox());

describe("chat outbox", () => {
  it("same client id is not duplicated", async () => {
    // AC-18: a message queued twice (double tap, reload) is sent once, with the same id as the key.
    const id = uuidv7();
    await enqueueMessage({ ...base, id, body: "হ্যালো" });
    await enqueueMessage({ ...base, id, body: "হ্যালো" });
    expect(chatOutbox("c1")).toHaveLength(1);

    const posts: Array<{ body: unknown; key: string | null }> = [];
    server.use(
      http.post("*/api/proxy/v1/conversations/c1/messages", async ({ request }) => {
        posts.push({ body: await request.json(), key: request.headers.get("Idempotency-Key") });
        return HttpResponse.json(
          {
            id,
            clientId: id,
            conversationId: "c1",
            senderId: "u1",
            kind: "text",
            body: "হ্যালো",
            createdAt: new Date().toISOString(),
          },
          { status: 201 },
        );
      }),
    );
    expect(await flushChatOutbox()).toBe(1);
    expect(posts).toEqual([{ body: { id, body: "হ্যালো" }, key: id }]);
    expect(chatOutbox()).toHaveLength(0);
  });

  it("flushes in order after reconnect", async () => {
    let online = false;
    const sent: string[] = [];
    server.use(
      http.post("*/api/proxy/v1/conversations/:cid/messages", async ({ request }) => {
        if (!online) return HttpResponse.error();
        const b = (await request.json()) as { id: string; body: string };
        sent.push(b.body);
        return HttpResponse.json({ id: b.id, clientId: b.id }, { status: 201 });
      }),
    );
    const t0 = Date.now();
    for (const [i, body] of ["এক", "দুই", "তিন"].entries())
      await enqueueMessage({ ...base, id: uuidv7(t0 + i), body, queuedAt: new Date(t0 + i).toISOString() });

    // Offline: the first send fails and the rest wait behind it, so order is kept.
    expect(await flushChatOutbox()).toBe(0);
    expect(chatOutbox("c1").map((m) => [m.body, m.tries])).toEqual([
      ["এক", 1],
      ["দুই", 0],
      ["তিন", 0],
    ]);

    online = true;
    const onSent: OutgoingMessage[] = [];
    expect(await flushChatOutbox({ onSent: (m) => onSent.push(m) })).toBe(3);
    expect(sent).toEqual(["এক", "দুই", "তিন"]);
    expect(onSent.map((m) => m.body)).toEqual(["এক", "দুই", "তিন"]);
    expect(chatOutbox()).toHaveLength(0);
  });

  it("marks failed after five tries and retries on request", async () => {
    const id = uuidv7();
    await enqueueMessage({ ...base, id, body: "x" });
    const send = vi.fn().mockRejectedValue(new TypeError("offline"));
    for (let i = 0; i < MAX_TRIES; i++) await flushChatOutbox({ send });
    expect(chatOutbox()[0]).toMatchObject({ tries: MAX_TRIES, failed: true });
    await flushChatOutbox({ send });
    expect(send).toHaveBeenCalledTimes(MAX_TRIES);

    retryMessage(id);
    send.mockResolvedValueOnce({ id });
    expect(await flushChatOutbox({ send })).toBe(1);
  });

  it("uuidv7 is version 7 and sorts by time", () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});
