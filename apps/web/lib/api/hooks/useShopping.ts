"use client";

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../client";
import { qk } from "../queryKeys";
import type { paths } from "../schema";

type ListPath = "/v1/families/{familyId}/shopping-lists/{listId}";
export type ShoppingList = paths[ListPath]["get"]["responses"][200]["content"]["application/json"];
export type ShoppingItem = ShoppingList["items"][number];
export type ToExpenseResult =
  paths["/v1/families/{familyId}/shopping-lists/{listId}/to-expense"]["post"]["responses"][200]["content"]["application/json"];

const isChecked = (i: Pick<ShoppingItem, "checkedAt">): boolean => i.checkedAt != null;

/** Last write wins per item by `updatedAt` (T-WEB-29 step 5). */
export function mergeItem(list: ShoppingList, item: ShoppingItem): ShoppingList {
  const old = list.items.find((x) => x.id === item.id);
  if (old && old.updatedAt > item.updatedAt) return list;
  if (item.deletedAt) return { ...list, items: list.items.filter((x) => x.id !== item.id) };
  return {
    ...list,
    items: old ? list.items.map((x) => (x.id === item.id ? { ...x, ...item } : x)) : [...list.items, item],
  };
}

export interface ShoppingTotals {
  boughtCount: number;
  boughtPaisa: number;
  todoCount: number;
  todoPaisa: number;
}

export function totals(items: ShoppingItem[]): ShoppingTotals {
  const t: ShoppingTotals = { boughtCount: 0, boughtPaisa: 0, todoCount: 0, todoPaisa: 0 };
  for (const i of items) {
    if (isChecked(i)) {
      t.boughtCount += 1;
      t.boughtPaisa += i.estPricePaisa ?? 0;
    } else {
      t.todoCount += 1;
      t.todoPaisa += i.estPricePaisa ?? 0;
    }
  }
  return t;
}

async function loadList(familyId: string): Promise<ShoppingList> {
  const base = `/v1/families/${encodeURIComponent(familyId)}/shopping-lists`;
  const { items } = await api<{ items: Array<{ id: string }> }>(`${base}?archived=false`);
  // One shared list per family for now: use the first, or open it on first visit.
  const id = items[0]?.id ?? (await api<{ id: string }>(base, { method: "POST", body: { name: "বাজারের তালিকা" } })).id; // i18n-allow
  return api<ShoppingList>(`${base}/${encodeURIComponent(id)}`);
}

/**
 * F5 shared bazaar list. The cache entry `qk.family(id).shopping()` holds the list with its items;
 * `shopping.item` frames patch it in place (bridge.ts) and local edits are optimistic.
 */
export function useShopping(familyId: string, meId: string | null) {
  const qc = useQueryClient();
  const key = qk.family(familyId).shopping();
  const query = useQuery({ queryKey: key, queryFn: () => loadList(familyId) });
  const listId = query.data?.id;
  const base = `/v1/families/${encodeURIComponent(familyId)}/shopping-lists/${encodeURIComponent(listId ?? "")}`;

  const patchCache = useCallback(
    (fn: (l: ShoppingList) => ShoppingList) => qc.setQueryData<ShoppingList>(key, (l) => (l ? fn(l) : l)),
    [qc, key],
  );
  const settle = (item: ShoppingItem) => patchCache((l) => mergeItem(l, item));
  const refetch = () => void qc.invalidateQueries({ queryKey: key, exact: true });

  const toggle = useMutation({
    mutationFn: async ({ item, checked }: { item: ShoppingItem; checked: boolean }) =>
      api<ShoppingItem>(`${base}/items/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        body: { checked, clientUpdatedAt: new Date().toISOString() },
      }),
    onMutate: ({ item, checked }) => {
      const at = new Date().toISOString();
      patchCache((l) =>
        mergeItem(l, { ...item, checkedAt: checked ? at : null, checkedBy: checked ? meId : null, updatedAt: at }),
      );
    },
    onSuccess: settle,
    onError: refetch,
  });

  const add = useMutation({
    mutationFn: async (v: { name: string; qtyText: string | null }) =>
      api<ShoppingItem>(`${base}/items`, { method: "POST", body: { ...v, id: crypto.randomUUID() } }),
    onSuccess: settle,
    onError: refetch,
  });

  const toExpense = useMutation({
    mutationFn: () => api<ToExpenseResult>(`${base}/to-expense`, { method: "POST", body: {} }),
  });

  const items = useMemo(() => [...(query.data?.items ?? [])].sort((a, b) => a.position - b.position), [query.data]);
  return {
    list: query.data ?? null,
    items,
    totals: useMemo(() => totals(items), [items]),
    isLoading: query.isLoading,
    isError: query.isError,
    toggle: (item: ShoppingItem) => toggle.mutate({ item, checked: !isChecked(item) }),
    add: (v: { name: string; qtyText: string | null }) => add.mutateAsync(v),
    toExpense: () => toExpense.mutateAsync(),
    toExpensePending: toExpense.isPending,
    mutationFailed: toggle.isError || add.isError || toExpense.isError,
  };
}
