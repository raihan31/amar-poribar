import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/api/hooks/useNotificationPrefs";
import { qk } from "@/lib/api/queryKeys";
import type { ServerFrame } from "@/lib/realtime/protocol";
import { RealtimeContext, offlineRealtime, type RealtimeValue } from "@/lib/realtime/useRealtime";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { IncomingBuzz } from "./IncomingBuzz";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }) }));

const members = [
  { userId: "u1", role: "owner", name: "আব্বু", phone: "01700000001" },
  { userId: "u2", role: "admin", name: "আম্মু", phone: "01700000002" },
];

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
/** A quiet window that contains (or, with `quiet=false`, avoids) the current minute. */
function prefs(quiet: boolean) {
  const now = Date.now();
  const start = new Date(now + (quiet ? -60 : 60) * 60_000);
  const end = new Date(now + (quiet ? 60 : 120) * 60_000);
  return { ...DEFAULT_NOTIFICATION_PREFS, quietStart: hhmm(start), quietEnd: hhmm(end) };
}

function setup({ quiet = false }: { quiet?: boolean } = {}) {
  const handlers = new Map<string, Set<(f: ServerFrame) => void>>();
  const realtime: RealtimeValue = {
    ...offlineRealtime,
    status: "open",
    on: (type, handler) => {
      const set = handlers.get(type) ?? new Set();
      set.add(handler as (f: ServerFrame) => void);
      handlers.set(type, set);
      return () => set.delete(handler as (f: ServerFrame) => void);
    },
  };
  const emit = (frame: ServerFrame) => act(() => handlers.get(frame.t)?.forEach((h) => h(frame)));
  const seen: string[] = [];
  const replies: Array<{ id: string; body: unknown }> = [];
  server.use(
    http.get("*/api/proxy/v1/families/f1/members", () => HttpResponse.json(members)),
    http.post("*/api/proxy/v1/nudges/:id/seen", ({ params }) => {
      seen.push(String(params.id));
      return HttpResponse.json({ id: params.id, state: "seen", reply: null });
    }),
    http.post("*/api/proxy/v1/nudges/:id/reply", async ({ params, request }) => {
      replies.push({ id: String(params.id), body: await request.json() });
      return HttpResponse.json({ id: params.id, state: "replied", reply: "coming" });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(qk.notificationPrefs(), prefs(quiet));
  const family = { id: "f1", name: "রহিম পরিবার", role: "member" as const };
  const value: FamilyValue = { family, families: [family], role: "member", switchFamily: () => {}, me: { id: "u2" } };
  render(
    <QueryClientProvider client={qc}>
      <FamilyContext.Provider value={value}>
        <RealtimeContext.Provider value={realtime}>
          <IncomingBuzz />
        </RealtimeContext.Provider>
      </FamilyContext.Provider>
    </QueryClientProvider>,
  );
  return { emit, seen, replies };
}

const nudge = (extra: Record<string, unknown> = {}): ServerFrame =>
  ({
    t: "nudge",
    nudgeId: "n1",
    from: "u1",
    phraseId: "come_eat",
    phrase: "খেতে আসুন",
    intensity: "medium",
    ...extra,
  }) as ServerFrame;

describe("IncomingBuzz", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        constructor(public text: string) {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    push.mockReset();
  });

  it("vibrates medium pattern and speaks phrase", async () => {
    const { emit, seen } = setup();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    emit(nudge());
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleName("আব্বু আপনাকে কম্পন দিয়েছেন");
    expect(screen.getByText("খেতে আসুন")).toBeInTheDocument();
    await waitFor(() => expect(globalThis.__vibrations).toEqual([[300, 150, 300]]));
    expect(globalThis.__spoken).toEqual(["খেতে আসুন"]);
    expect(screen.getByText('"খেতে আসুন" বলা হচ্ছে')).toBeInTheDocument();
    await waitFor(() => expect(seen).toEqual(["n1"]));
  });

  it("quiet hours suppress vibration and speech", async () => {
    const { emit } = setup({ quiet: true });
    emit(nudge());
    expect(await screen.findByText("চুপ সময় · আওয়াজ বন্ধ")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(globalThis.__vibrations).toEqual([]);
    expect(globalThis.__spoken).toEqual([]);
  });

  it("server quiet flag also suppresses vibration and speech", async () => {
    const { emit } = setup();
    emit(nudge({ quiet: true, from: { id: "u1", name: "আব্বু" } }));
    expect(await screen.findByText("চুপ সময় · আওয়াজ বন্ধ")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(globalThis.__vibrations).toEqual([]);
    expect(globalThis.__spoken).toEqual([]);
  });

  it("reply coming posts reply", async () => {
    const { emit, replies } = setup();
    emit(nudge());
    await userEvent.click(await screen.findByRole("button", { name: "আসছি" }));
    await waitFor(() => expect(replies).toEqual([{ id: "n1", body: { reply: "coming" } }]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("call reply opens a call to the sender", async () => {
    const { emit, replies } = setup();
    emit(nudge());
    await userEvent.click(await screen.findByRole("button", { name: "ফোন করি" }));
    await waitFor(() => expect(replies[0]?.body).toEqual({ reply: "call" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/call/new?to=u1"));
  });

  it("no animation with reduced motion", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...original(q), matches: q.includes("prefers-reduced-motion") })) as never;
    try {
      const { emit } = setup();
      emit(nudge());
      const rings = await screen.findByTestId("buzz-rings");
      expect(rings).not.toHaveClass("buzz-in-rings--animate");
    } finally {
      window.matchMedia = original;
    }
  });

  it("rings animate without reduced motion", async () => {
    const { emit } = setup();
    emit(nudge());
    expect(await screen.findByTestId("buzz-rings")).toHaveClass("buzz-in-rings--animate");
  });
});
