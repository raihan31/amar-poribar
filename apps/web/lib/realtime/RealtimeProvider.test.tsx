import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, passthrough } from "msw";
import { useEffect } from "react";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FamilyRow } from "@/components/features/home/FamilyRow";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { usePresence } from "@/lib/home/useHomeData";
import { I18nProvider } from "@/lib/i18n/provider";
import { server } from "@/mocks/server";
import { startMockWsServer, type MockWsServer } from "@/mocks/ws-server";
import { RealtimeProvider } from "./RealtimeProvider";
import type { WebSocketLike } from "./socket";
import { useRealtime } from "./useRealtime";

const family: FamilyValue = {
  family: { id: "fam-1", name: "রহিম পরিবার", role: "owner" },
  families: [{ id: "fam-1", name: "রহিম পরিবার", role: "owner" }],
  role: "owner",
  switchFamily: () => {},
  me: { id: "u1" },
};
const members = [
  { userId: "u1", role: "owner" as const, name: "আব্বু", phone: "01700000001" },
  { userId: "u2", role: "member" as const, name: "আম্মু", phone: "01700000002" },
];

const createSocket = (url: string) => new WebSocket(url) as unknown as WebSocketLike;
const getToken = async () => "u1";

function Home() {
  const presence = usePresence("fam-1");
  const online = new Set((presence.data ?? []).filter((p) => p.online).map((p) => p.userId));
  return <FamilyRow members={members} online={online} />;
}

function Status() {
  const { status } = useRealtime();
  return <p data-testid="status">{status}</p>;
}

function renderWith(url: string, children = <Home />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
        <FamilyContext.Provider value={family}>
          <RealtimeProvider url={url} createSocket={createSocket} getToken={getToken}>
            <Status />
            {children}
          </RealtimeProvider>
        </FamilyContext.Provider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

let ws: MockWsServer;
beforeEach(async () => {
  ws = await startMockWsServer();
  server.use(
    // The `ws` client upgrades over plain HTTP, which MSW would otherwise reject as unhandled.
    http.get(`http://localhost:${ws.port}/v1/ws`, () => passthrough()),
    http.get("*/api/proxy/v1/families/fam-1/presence", () =>
      HttpResponse.json({
        items: [
          { userId: "u1", online: true, lastSeenBucket: "now", quietNow: false },
          { userId: "u2", online: false, lastSeenBucket: "earlier", quietNow: false },
        ],
      }),
    ),
  );
});
afterEach(async () => {
  await ws.close();
});

describe("RealtimeProvider", () => {
  it("a presence frame from the mock server flips the dot without reload", async () => {
    renderWith(ws.url);
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("open"));
    await waitFor(() => expect(screen.getByLabelText("আম্মু, অফলাইন")).toBeInTheDocument());
    await waitFor(() => expect([...ws.clients].some((c) => c.userId === "u1")).toBe(true));

    act(() => ws.broadcast({ t: "presence", userId: "u2", online: true }, "fam-1"));
    await waitFor(() => expect(screen.getByLabelText("আম্মু, অনলাইন")).toBeInTheDocument());
    const client = [...ws.clients][0]!;
    expect(client.received[0]).toMatchObject({ t: "auth", token: "u1", familyId: "fam-1" });
  });

  it("send with ack round-trips through the mock server", async () => {
    let result = "";
    function Sender() {
      const { status, send } = useRealtime();
      useEffect(() => {
        if (status !== "open") return;
        send({ t: "msg.read", conversationId: "c1", upTo: "m1" }, { ack: true }).then(
          () => (result = "acked"),
          (e: Error) => (result = e.message),
        );
      }, [status, send]);
      return null;
    }
    renderWith(ws.url, <Sender />);
    await waitFor(() => expect(result).toBe("acked"));
  });

  it("stays closed without a WebSocket URL", () => {
    renderWith("");
    expect(screen.getByTestId("status")).toHaveTextContent("closed");
  });
});
