import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "@/mocks/server";
import { qk } from "../queryKeys";
import { prependInboxItem, useInbox, type InboxCache, type InboxItem } from "./useInbox";

const INBOX = "*/api/proxy/v1/inbox";
const READ = "*/api/proxy/v1/inbox/read";

const item = (n: number, readAt: string | null = null): InboxItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: "budget_threshold",
  title: "বাজেট",
  body: `খবর ${n}`,
  speechText: `খবর ${n}`,
  data: {},
  familyId: "f1",
  readAt,
  seq: n,
  createdAt: `2026-12-0${n}T10:00:00.000Z`,
});

function setup(items: InboxItem[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads: Array<{ at: number; body: unknown }> = [];
  server.use(
    http.get(INBOX, () =>
      HttpResponse.json({ items, nextCursor: null, unread: items.filter((i) => !i.readAt).length }),
    ),
    http.post(READ, async ({ request }) => {
      reads.push({ at: Date.now(), body: await request.json() });
      return HttpResponse.json({ updated: 1 });
    }),
  );
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: qc }, children);
  const hook = renderHook(() => useInbox("f1"), { wrapper });
  return { qc, reads, hook };
}

describe("useInbox", () => {
  it("marks read after delay", async () => {
    const { reads, hook } = setup([item(2), item(1, "2026-12-01T11:00:00.000Z")]);
    await waitFor(() => expect(hook.result.current.items).toHaveLength(2));
    const loadedAt = Date.now();
    expect(reads).toHaveLength(0);
    await waitFor(() => expect(reads).toHaveLength(1), { timeout: 4000 });
    expect(reads[0]!.at - loadedAt).toBeGreaterThanOrEqual(1400);
    expect(reads[0]!.body).toEqual({ ids: [item(2).id] });
    await waitFor(() => expect(hook.result.current.unread).toBe(0));
    // Already-sent ids are not posted again.
    await new Promise((r) => setTimeout(r, 1700));
    expect(reads).toHaveLength(1);
  });

  it("live item is prepended once", async () => {
    const { qc, hook } = setup([item(1)]);
    await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
    prependInboxItem(qc, "f1", item(3));
    prependInboxItem(qc, "f1", item(3));
    await waitFor(() => expect(hook.result.current.items.map((i) => i.seq)).toEqual([3, 1]));
    expect(qc.getQueryData<InboxCache>(qk.family("f1").inbox())!.pages[0]!.unread).toBe(2);
  });
});
