import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/mocks/server";
import { enqueueMessage, resetChatOutbox } from "@/lib/chat/outbox";
import { applyFrame } from "@/lib/realtime/bridge";
import { parseServerFrame } from "@/lib/realtime/protocol";
import {
  mergeMessages,
  normalizeConversations,
  sortConversations,
  useMessages,
  type Conversation,
} from "./useMessages";

const FAMILY = "f1";
const CID = "c1";
const msg = (id: string, senderId: string, body: string, extra: Record<string, unknown> = {}) => ({
  id,
  conversationId: CID,
  senderId,
  kind: "text",
  body,
  createdAt: "2026-12-05T12:00:00.000Z",
  ...extra,
});

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: qc }, children);
  const hook = renderHook(() => useMessages(FAMILY, CID), { wrapper });
  return { qc, ...hook };
}

const frame = (message: object) => parseServerFrame({ t: "msg", id: "e1", message })!;

beforeEach(() => {
  resetChatOutbox();
  server.use(
    http.get(`*/api/proxy/v1/conversations/${CID}/messages`, () =>
      HttpResponse.json({ items: [msg("m1", "u2", "আগের")], nextCursor: null }),
    ),
  );
});

describe("useMessages", () => {
  it("remote msg appends once", async () => {
    const { qc, result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    const incoming = msg("m2", "u2", "নতুন");
    act(() => {
      applyFrame(qc, { familyId: FAMILY, meId: "u1" }, frame(incoming));
      applyFrame(qc, { familyId: FAMILY, meId: "u1" }, frame(incoming));
    });
    await waitFor(() => expect(result.current.messages.map((m) => m.body)).toEqual(["আগের", "নতুন"]));
  });

  it("own queued message and its echo show once", async () => {
    const { qc, result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    await act(() =>
      enqueueMessage({ id: "client-1", familyId: FAMILY, conversationId: CID, body: "আমার", senderId: "u1" }),
    );
    expect(result.current.messages.at(-1)).toMatchObject({ body: "আমার", status: "sending" });

    // The server's row has its own id; its client id ties it to the queued copy.
    act(() =>
      applyFrame(qc, { familyId: FAMILY, meId: "u1" }, frame(msg("m9", "u1", "আমার", { clientId: "client-1" }))),
    );
    await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ id: "m9" }));
    const mine = result.current.messages.filter((m) => m.body === "আমার");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.status).toBeUndefined();
  });
});

describe("conversation helpers", () => {
  it("accepts the {items} contract and puts the group first", () => {
    const list = normalizeConversations({
      totalUnread: 1,
      items: [
        { id: "d1", kind: "direct", last: { id: "2", kind: "text", createdAt: "2026-12-05T10:00:00Z" } },
        { id: "g", kind: "group", last: { id: "1", kind: "text", createdAt: "2026-12-04T10:00:00Z" } },
        { id: "d2", kind: "direct", last: { id: "3", kind: "text", createdAt: "2026-12-05T11:00:00Z" } },
      ],
    });
    expect(sortConversations(list).map((c: Conversation) => c.id)).toEqual(["g", "d2", "d1"]);
  });

  it("merge keeps history oldest first then queued", () => {
    const out = mergeMessages(
      [{ items: [msg("m2", "u2", "b"), msg("m1", "u2", "a")] }],
      [
        {
          id: "q",
          familyId: FAMILY,
          conversationId: CID,
          body: "c",
          senderId: "u1",
          queuedAt: "x",
          tries: 5,
          failed: true,
        },
      ],
    );
    expect(out.map((m) => [m.body, m.status])).toEqual([
      ["a", undefined],
      ["b", undefined],
      ["c", "failed"],
    ]);
  });

  it("waiting voice note shows as sending until the server copy arrives", () => {
    const blob = new Blob(["x"]);
    const note = {
      id: "vn",
      familyId: FAMILY,
      conversationId: CID,
      senderId: "u1",
      kind: "voice" as const,
      blob,
      mime: "audio/webm;codecs=opus",
      durationMs: 12_000,
      queuedAt: "2026-12-05T12:00:00Z",
      tries: 1,
      failed: false,
    };
    const queued = mergeMessages([{ items: [msg("m1", "u2", "a")] }], [], [note]);
    expect(queued[1]).toMatchObject({ id: "vn", kind: "voice", status: "sending", localBlob: blob });
    const stored = mergeMessages([{ items: [{ ...msg("m9", "u1", ""), kind: "voice", clientId: "vn" }] }], [], [note]);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.status).toBeUndefined();
  });
});
