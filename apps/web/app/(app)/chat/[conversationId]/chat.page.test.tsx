import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { resetChatOutbox } from "@/lib/chat/outbox";
import ChatThreadPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ conversationId: "c1" }),
}));

const members = [
  { userId: "u1", role: "owner", displayName: "আব্বু" },
  { userId: "u2", role: "member", displayName: "আম্মু" },
];
const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function setup(items: object[]) {
  const posted: unknown[] = [];
  const read: unknown[] = [];
  server.use(
    http.get("*/api/proxy/v1/families/f1/members", () => HttpResponse.json(members)),
    http.get("*/api/proxy/v1/me/notification-preferences", () => HttpResponse.json({ hidePresence: false })),
    http.get("*/api/proxy/v1/families/f1/conversations", () =>
      HttpResponse.json({
        totalUnread: 1,
        items: [
          {
            id: "c1",
            kind: "group",
            title: "সবাই",
            unread: 1,
            members: members.map(({ userId, displayName }) => ({ userId, displayName })),
          },
        ],
      }),
    ),
    http.get("*/api/proxy/v1/conversations/c1/messages", () => HttpResponse.json({ items, nextCursor: null })),
    http.post("*/api/proxy/v1/conversations/c1/messages", async ({ request }) => {
      const b = (await request.json()) as { id: string; body: string };
      posted.push(b);
      return HttpResponse.json(
        {
          id: "srv-1",
          clientId: b.id,
          conversationId: "c1",
          senderId: "u1",
          kind: "text",
          body: b.body,
          createdAt: new Date().toISOString(),
        },
        { status: 201 },
      );
    }),
    http.post("*/api/proxy/v1/conversations/c1/read", async ({ request }) => {
      read.push(await request.json());
      return HttpResponse.json({ lastReadMessageId: "x" });
    }),
  );
  const family = { id: "f1", name: "রহিম পরিবার", role: "owner" as const };
  const value: FamilyValue = { family, families: [family], role: "owner", switchFamily: () => {}, me: { id: "u1" } };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <FamilyContext.Provider value={value}>
        <ChatThreadPage />
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { posted, read };
}

beforeEach(() => resetChatOutbox());

describe("chat thread page", () => {
  it("private expense creates no card", async () => {
    // The server only sends cards for non-private expenses (AC-19); the screen renders exactly what arrives.
    setup([
      { id: "m3", conversationId: "c1", senderId: "u2", kind: "text", body: "বাজার হলো", createdAt: at(1) },
      {
        id: "m2",
        conversationId: "c1",
        senderId: null,
        kind: "system",
        body: null,
        meta: { card: "expense", by: "u2", category: "বাজার", amountPaisa: 85_000, transactionId: "t1" },
        createdAt: at(2),
      },
    ]);
    const list = await screen.findByRole("list", { name: "সবাই" });
    expect(within(list).getAllByRole("link", { name: /খরচ লিখেছেন/ })).toHaveLength(1);
    expect(screen.getByText("আম্মু", { selector: ".chat-head-members" })).toBeInTheDocument();
    expect(screen.getByRole("separator")).toHaveTextContent("আজ");
  });

  it("sends with a client id, then shows the stored message once and marks the thread read", async () => {
    const { posted, read } = setup([
      { id: "m1", conversationId: "c1", senderId: "u2", kind: "text", body: "ইলিশ নেব?", createdAt: at(3) },
    ]);
    await screen.findByText("ইলিশ নেব?");
    await waitFor(() => expect(read).toEqual([{ upTo: "m1" }]), { timeout: 2000 });

    await userEvent.type(screen.getByRole("textbox", { name: "এখানে লিখুন…" }), "হ্যাঁ, দুই কেজি{Enter}");
    await waitFor(() => expect(posted).toHaveLength(1));
    const sent = posted[0] as { id: string; body: string };
    expect(sent.body).toBe("হ্যাঁ, দুই কেজি");
    expect(sent.id).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.getByText("পৌঁছেছে")).toBeInTheDocument());
    expect(screen.getAllByText("হ্যাঁ, দুই কেজি")).toHaveLength(1);
  });
});
