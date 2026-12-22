"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { api } from "../client";
import { qk } from "../queryKeys";
import type { paths } from "../schema";

export type InboxPage = paths["/v1/inbox"]["get"]["responses"]["2XX"]["content"]["application/json"];
export type InboxItem = InboxPage["items"][number];
export type InboxCache = InfiniteData<InboxPage, string | undefined>;

/** The item has to stay on screen this long before it counts as read (F3). */
export const MARK_READ_DELAY_MS = 1500;
/** Server cap on `ids` per `POST /v1/inbox/read`. */
const READ_BATCH = 200;

/**
 * Puts a live item (WebSocket `inbox` frame, T-WEB-31) at the top of the cached first page.
 * No cache yet: nothing to patch, the next fetch brings it.
 */
export function prependInboxItem(qc: QueryClient, familyId: string, item: InboxItem): void {
  qc.setQueryData<InboxCache>(qk.family(familyId).inbox(), (old) => {
    if (!old || old.pages.length === 0) return old;
    const known = old.pages.some((p) => p.items.some((i) => i.id === item.id));
    if (known) return old;
    const [first, ...rest] = old.pages;
    return {
      ...old,
      pages: [{ ...first!, items: [item, ...first!.items], unread: first!.unread + (item.readAt ? 0 : 1) }, ...rest],
    };
  });
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

/**
 * F3 inbox: `GET /v1/inbox?cursor=` as an infinite query, newest first (FR-NOTIF-04).
 * Unread items are marked read with `POST /v1/inbox/read {ids}` once the page has been visible for 1.5 s.
 * Items keep their `readAt` from the fetch so the screen does not reshuffle while it is open.
 */
export function useInbox(familyId: string, opts: { markReadDelayMs?: number } = {}) {
  const delay = opts.markReadDelayMs ?? MARK_READ_DELAY_MS;
  const qc = useQueryClient();
  const key = qk.family(familyId).inbox();
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<InboxPage>(pageParam ? `/v1/inbox?cursor=${encodeURIComponent(pageParam)}` : "/v1/inbox"),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });

  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: InboxItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [query.data]);

  const visible = usePageVisible();
  const sent = useRef(new Set<string>());
  const unreadKey = items
    .filter((i) => i.readAt === null)
    .map((i) => i.id)
    .join(",");

  useEffect(() => {
    const ids = unreadKey
      .split(",")
      .filter((id) => id !== "" && !sent.current.has(id))
      .slice(0, READ_BATCH);
    if (!visible || ids.length === 0) return;
    const timer = setTimeout(() => {
      ids.forEach((id) => sent.current.add(id));
      api("/v1/inbox/read", { method: "POST", body: { ids } })
        .then(() =>
          qc.setQueryData<InboxCache>(qk.family(familyId).inbox(), (old) =>
            old ? { ...old, pages: old.pages.map((p) => ({ ...p, unread: Math.max(0, p.unread - ids.length) })) } : old,
          ),
        )
        .catch(() => ids.forEach((id) => sent.current.delete(id)));
    }, delay);
    return () => clearTimeout(timer);
  }, [visible, unreadKey, delay, qc, familyId]);

  /** Removes one item (`DELETE /v1/inbox/:id`), e.g. a declined or accepted invite. */
  const remove = useCallback(
    async (id: string) => {
      await api(`/v1/inbox/${encodeURIComponent(id)}`, { method: "DELETE" });
      qc.setQueryData<InboxCache>(qk.family(familyId).inbox(), (old) =>
        old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.filter((i) => i.id !== id) })) } : old,
      );
    },
    [qc, familyId],
  );

  return {
    items,
    unread: query.data?.pages[0]?.unread ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    hasMore: query.hasNextPage,
    loadMore: query.fetchNextPage,
    loadingMore: query.isFetchingNextPage,
    remove,
  };
}
