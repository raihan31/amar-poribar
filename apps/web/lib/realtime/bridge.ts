import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { qk } from "@/lib/api/queryKeys";
import type { PresenceRow } from "@/lib/home/useHomeData";
import type { FrameOf, RealtimeMessage, RealtimeShoppingItem, ServerFrame } from "./protocol";

/**
 * Cache shapes the bridge understands. A list cache may be a plain array, an object with `items`,
 * or an infinite query (`{ pages, pageParams }`) whose first page is either of those; the newest
 * item is first (T-WEB-33/34 read them newest-first).
 */
type WithId = { id: string; [key: string]: unknown };
type Page = WithId[] | { items: WithId[]; [key: string]: unknown };

export interface ConversationRow {
  id: string;
  unread?: number;
  lastMessage?: unknown;
  [key: string]: unknown;
}

export interface BridgeOptions {
  familyId: string;
  /** Signed-in user; own messages never raise the unread count. */
  meId?: string | null;
  /** Opens the incoming buzz overlay (T-WEB-32). */
  onNudge?: (frame: FrameOf<"nudge">) => void;
  /** Opens the incoming call UI (T-WEB-35). */
  onCallInvite?: (frame: FrameOf<"call.invite">) => void;
}

function isPage(d: unknown): d is Page {
  return Array.isArray(d) || (!!d && typeof d === "object" && Array.isArray((d as { items?: unknown }).items));
}

function pageItems(p: Page): WithId[] {
  return Array.isArray(p) ? p : p.items;
}

function withItems(p: Page, items: WithId[]): Page {
  return Array.isArray(p) ? items : { ...p, items };
}

/** Applies `fn` to every page of a list cache; unknown shapes are returned untouched. */
function mapPages(data: unknown, fn: (p: Page, index: number) => Page): unknown {
  if (isPage(data)) return fn(data, 0);
  if (data && typeof data === "object" && Array.isArray((data as { pages?: unknown }).pages)) {
    const d = data as { pages: Page[]; pageParams: unknown[] };
    return { ...d, pages: d.pages.map((p, i) => (isPage(p) ? fn(p, i) : p)) };
  }
  return data;
}

function listHas(data: unknown, id: string): boolean {
  let found = false;
  mapPages(data, (p) => {
    if (pageItems(p).some((x) => x.id === id)) found = true;
    return p;
  });
  return found;
}

/** Puts `item` first in the newest page unless it is already there (own REST send echoed back). */
export function prependItem(data: unknown, item: WithId): unknown {
  if (data === undefined || listHas(data, item.id)) return data;
  return mapPages(data, (p, i) => (i === 0 ? withItems(p, [item, ...pageItems(p)]) : p));
}

function mapItems(data: unknown, fn: (x: WithId) => WithId): unknown {
  return mapPages(data, (p) => withItems(p, pageItems(p).map(fn)));
}

function isMessagesKey(key: QueryKey, familyId: string): boolean {
  return key[0] === "family" && key[1] === familyId && key[2] === "conversations" && key[4] === "messages";
}

function onMessage(qc: QueryClient, o: BridgeOptions, message: RealtimeMessage): void {
  const keys = qk.family(o.familyId);
  qc.setQueryData(keys.messages(message.conversationId), (d: unknown) => prependItem(d, message));

  const list = qc.getQueryData<ConversationRow[]>(keys.conversations());
  if (!Array.isArray(list)) return;
  const row = list.find((c) => c.id === message.conversationId);
  if (!row) {
    // A conversation this client has not seen yet: let the list refetch.
    void qc.invalidateQueries({ queryKey: keys.conversations(), exact: true });
    return;
  }
  const mine = !!o.meId && message.senderId === o.meId;
  const updated: ConversationRow = {
    ...row,
    lastMessage: message,
    unread: mine ? (row.unread ?? 0) : (row.unread ?? 0) + 1,
  };
  qc.setQueryData(keys.conversations(), [updated, ...list.filter((c) => c !== row)]);
}

function onReceipt(qc: QueryClient, o: BridgeOptions, f: FrameOf<"msg.receipt">): void {
  const keys = qk.family(o.familyId);
  // Message ids are UUID v7 (SRS §6.2), so string order is time order.
  qc.setQueryData(keys.messages(f.conversationId), (d: unknown) =>
    mapItems(d, (m) => {
      if (m.id > f.upTo || m.senderId === f.userId) return m;
      const readBy = Array.isArray(m.readBy) ? (m.readBy as string[]) : [];
      return readBy.includes(f.userId) ? m : { ...m, readBy: [...readBy, f.userId] };
    }),
  );
  if (o.meId && f.userId === o.meId) {
    qc.setQueryData(keys.conversations(), (d: unknown) =>
      Array.isArray(d) ? (d as ConversationRow[]).map((c) => (c.id === f.conversationId ? { ...c, unread: 0 } : c)) : d,
    );
  }
}

function onDeleted(qc: QueryClient, o: BridgeOptions, f: FrameOf<"msg.deleted">): void {
  const deletedAt = f.ts ?? new Date().toISOString();
  const tombstone = (m: WithId) => (m.id === f.messageId ? { ...m, body: null, mediaId: null, deletedAt } : m);
  qc.setQueriesData(
    {
      predicate: (q) =>
        isMessagesKey(q.queryKey, o.familyId) && (!f.conversationId || q.queryKey[3] === f.conversationId),
    },
    (d: unknown) => mapItems(d, tombstone),
  );
}

function onPresence(qc: QueryClient, o: BridgeOptions, f: FrameOf<"presence">): void {
  qc.setQueryData(qk.family(o.familyId).presence(), (d: PresenceRow[] | undefined) => {
    const row: PresenceRow = { userId: f.userId, online: f.online, lastSeenAt: f.online ? null : (f.ts ?? null) };
    if (!Array.isArray(d)) return [row];
    return d.some((p) => p.userId === f.userId)
      ? d.map((p) => (p.userId === f.userId ? { ...p, ...row } : p))
      : [...d, row];
  });
}

function onInbox(qc: QueryClient, o: BridgeOptions, f: FrameOf<"inbox">): void {
  qc.setQueryData(qk.family(o.familyId).inbox(), (d: unknown) => {
    const next = prependItem(d, f.item);
    if (next === d) return d;
    // Badge: bump a server-sent `unread` count on the newest page when the cache has one.
    return mapPages(next, (p, i) =>
      i === 0 && !Array.isArray(p) && typeof p.unread === "number" ? { ...p, unread: p.unread + 1 } : p,
    );
  });
}

/** Last write wins per item by `updatedAt`; `deletedAt` removes the row. */
function patchShopping(data: unknown, item: RealtimeShoppingItem): unknown {
  const patchPage = (p: Page): Page => {
    const items = pageItems(p);
    const old = items.find((x) => x.id === item.id);
    if (old && typeof old.updatedAt === "string" && item.updatedAt && old.updatedAt > item.updatedAt) return p;
    if (item.deletedAt)
      return withItems(
        p,
        items.filter((x) => x.id !== item.id),
      );
    if (old)
      return withItems(
        p,
        items.map((x) => (x.id === item.id ? { ...x, ...item } : x)),
      );
    const listId = (p as { id?: unknown }).id;
    const belongs = !item.listId || listId === undefined || listId === item.listId;
    return belongs ? withItems(p, [...items, item]) : p;
  };
  if (isPage(data)) return patchPage(data);
  if (data && typeof data === "object" && Array.isArray((data as { lists?: unknown }).lists)) {
    const d = data as { lists: unknown[] };
    return { ...d, lists: d.lists.map((l) => (isPage(l) ? patchPage(l) : l)) };
  }
  return data;
}

/** Applies one server frame to the React Query cache (T-WEB-31 step 7). */
export function applyFrame(qc: QueryClient, o: BridgeOptions, frame: ServerFrame): void {
  switch (frame.t) {
    case "msg":
      return onMessage(qc, o, frame.message);
    case "msg.receipt":
      return onReceipt(qc, o, frame);
    case "msg.deleted":
      return onDeleted(qc, o, frame);
    case "presence":
      return onPresence(qc, o, frame);
    case "inbox":
      return onInbox(qc, o, frame);
    case "shopping.item":
      qc.setQueryData(qk.family(o.familyId).shopping(), (d: unknown) => patchShopping(d, frame.item));
      return;
    case "nudge":
      o.onNudge?.(frame);
      return;
    case "call.invite":
      o.onCallInvite?.(frame as FrameOf<"call.invite">);
      return;
    default:
      return;
  }
}

/** After a reconnect, refetch what may have been missed while offline (SRS §8.5). */
export function catchUp(qc: QueryClient, familyId: string): Promise<unknown> {
  const keys = qk.family(familyId);
  return Promise.all([
    qc.invalidateQueries({ queryKey: keys.conversations() }),
    qc.invalidateQueries({ queryKey: keys.inbox() }),
    qc.invalidateQueries({ queryKey: keys.presence() }),
  ]);
}
