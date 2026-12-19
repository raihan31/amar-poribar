import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import type { ServerFrame } from "@/lib/realtime/protocol";
import { RealtimeContext, offlineRealtime, type RealtimeValue } from "@/lib/realtime/useRealtime";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { IncomingCall } from "./IncomingCall";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }) }));

const CALL = "11111111-1111-4111-8111-111111111111";
const invite = { t: "call.invite", callId: CALL, from: { id: "u1", name: "আব্বু" } } as ServerFrame;

function setup() {
  const handlers = new Map<string, Set<(f: ServerFrame) => void>>();
  const send = vi.fn(async () => {});
  const realtime: RealtimeValue = {
    ...offlineRealtime,
    status: "open",
    send,
    on: (type, handler) => {
      const set = handlers.get(type) ?? new Set();
      set.add(handler as (f: ServerFrame) => void);
      handlers.set(type, set);
      return () => set.delete(handler as (f: ServerFrame) => void);
    },
  };
  const emit = (frame: ServerFrame) => act(() => handlers.get(frame.t)?.forEach((h) => h(frame)));
  server.use(http.get("*/api/proxy/v1/families/f1/members", () => HttpResponse.json([])));
  const family = { id: "f1", name: "রহিম পরিবার", role: "member" as const };
  const value: FamilyValue = { family, families: [family], role: "member", switchFamily: () => {}, me: { id: "u2" } };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FamilyContext.Provider value={value}>
        <RealtimeContext.Provider value={realtime}>
          <IncomingCall />
        </RealtimeContext.Provider>
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { emit, send };
}

describe("IncomingCall", () => {
  const play = vi.fn(async () => {});
  const vibrate = vi.fn(() => true);
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal(
      "Audio",
      class {
        loop = false;
        play = play;
        pause = vi.fn();
      },
    );
    (navigator as { vibrate: unknown }).vibrate = vibrate;
    push.mockClear();
    vibrate.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rings for 45 seconds then marks missed", async () => {
    const { emit } = setup();
    await emit(invite);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("আব্বু ভিডিও কল করছেন")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ধরুন/ })).toBeInTheDocument();
    expect(play).toHaveBeenCalled();
    expect(vibrate).toHaveBeenCalledWith([500, 300]);
    const before = vibrate.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(44_000));
    expect(screen.queryByText("মিস কল")).not.toBeInTheDocument();
    expect(vibrate.mock.calls.length).toBeGreaterThan(before + 20); // repeats every 800 ms
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(screen.getByText("মিস কল")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ধরুন/ })).not.toBeInTheDocument();
  });

  it("accepting opens the call screen; declining sends call.rejected", async () => {
    const { emit, send } = setup();
    await emit(invite);
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole("button", { name: /রাখুন/ }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ t: "call.rejected", callId: CALL }));
    await emit(invite);
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole("button", { name: /ধরুন/ }));
    expect(push).toHaveBeenCalledWith(`/call/${CALL}?from=u1`);
  });

  it("caller cancelling dismisses the overlay", async () => {
    const { emit } = setup();
    await emit(invite);
    await emit({ t: "call.cancel", callId: CALL } as ServerFrame);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
