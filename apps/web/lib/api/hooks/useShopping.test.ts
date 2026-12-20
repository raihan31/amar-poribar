import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "@/mocks/server";
import { applyFrame } from "@/lib/realtime/bridge";
import { parseServerFrame } from "@/lib/realtime/protocol";
import { qk } from "../queryKeys";
import { totals, useShopping, type ShoppingItem } from "./useShopping";

const LISTS = "*/api/proxy/v1/families/f1/shopping-lists";
const item = (id: string, over: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  name: `আইটেম ${id}`,
  addedBy: "u2",
  checkedAt: null,
  checkedBy: null,
  estPricePaisa: null,
  position: Number(id.replace(/\D/g, "")) || 0,
  qtyText: null,
  updatedAt: "2026-12-05T10:00:00.000Z",
  ...over,
});

function setup(items: ShoppingItem[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const patches: unknown[] = [];
  server.use(
    http.get(LISTS, () => HttpResponse.json({ items: [{ id: "L1" }] })),
    http.get(`${LISTS}/L1`, () =>
      HttpResponse.json({ id: "L1", name: "বাজার", archivedAt: null, createdAt: "", createdBy: "u1", items }),
    ),
    http.patch(`${LISTS}/L1/items/:id`, async ({ request, params }) => {
      patches.push(await request.json());
      return HttpResponse.json(
        item(String(params.id), {
          checkedAt: "2026-12-05T10:05:00.000Z",
          checkedBy: "me",
          updatedAt: "2026-12-05T10:05:00.000Z",
        }),
      );
    }),
  );
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: qc }, children);
  return { qc, patches, hook: renderHook(() => useShopping("f1", "me"), { wrapper }) };
}

describe("useShopping", () => {
  it("remote event updates list in place", async () => {
    const { qc, hook } = setup([item("i1", { name: "চাল" })]);
    await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
    const frame = parseServerFrame(
      JSON.stringify({
        t: "shopping.item",
        item: {
          ...item("i1", { name: "চাল" }),
          checkedAt: "2026-12-05T10:01:00.000Z",
          checkedBy: "u2",
          updatedAt: "2026-12-05T10:01:00.000Z",
        },
      }),
    )!;
    act(() => applyFrame(qc, { familyId: "f1", meId: "me" }, frame));
    await waitFor(() => expect(hook.result.current.items[0]).toMatchObject({ id: "i1", checkedBy: "u2" }));
    expect(hook.result.current.totals.boughtCount).toBe(1);
    expect(qc.getQueryData(qk.family("f1").shopping())).toBeTruthy();
  });

  it("toggle is optimistic and marks bought by me", async () => {
    const { patches, hook } = setup([item("i1")]);
    await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
    act(() => hook.result.current.toggle(hook.result.current.items[0]!));
    await waitFor(() => expect(hook.result.current.items[0]).toMatchObject({ checkedBy: "me" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ checked: true });
  });

  it("totals split bought and pending", () => {
    const t = totals([
      item("i1", { checkedAt: "x", estPricePaisa: 35000 }),
      item("i2", { estPricePaisa: 280000 }),
      item("i3"),
    ]);
    expect(t).toEqual({ boughtCount: 1, boughtPaisa: 35000, todoCount: 2, todoPaisa: 280000 });
  });
});
