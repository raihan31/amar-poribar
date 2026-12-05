"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { queryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  enqueueMessage,
  flushChatOutbox,
  retryMessage,
  useChatOutbox,
  uuidv7,
  type OutgoingMessage,
} from "@/lib/chat/outbox";
import { flushMediaOutbox, retryMediaNote, useMediaOutbox, type MediaNote } from "@/lib/media/upload";
import { prependItem } from "@/lib/realtime/bridge";
import { useRealtime } from "@/lib/realtime/useRealtime";
import { api } from "../client";
import { qk } from "../queryKeys";

/** Shapes of T-COMM-04/05/06 (SRS §8.2) until the comms routes are in the generated schema. */
export type MessageKind = "text" | "voice" | "video" | "system";

export interface ChatMember {
  userId: string;
  displayName?: string | null;
  name?: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  clientId?: string | null;
  senderId: string | null;
  kind: MessageKind | string;
  body: string | null;
  media?: { id?: string; durationMs?: number | null } | null;
  meta?: Record<string, unknown> | null;
  createdAt: string;
  deletedAt?: string | null;
  receipts?: Array<{ userId: string; readAt?: string | null }>;
  /** Added by the realtime bridge from `msg.receipt` frames. */
  readBy?: string[];
  /** Client only: still in the outbox. */
  status?: "sending" | "failed";
  /** Client only: a voice/video note waiting in `outbox.media`, playable before upload. */
  localBlob?: Blob | null;
}

export interface LastMessage {
  id: string;
  kind: MessageKind | string;
  preview?: string | null;
  body?: string | null;
  senderId?: string | null;
  createdAt: string;
  meta?: Record<string, unknown> | null;
  media?: ChatMessage["media"];
  deletedAt?: string | null;
}

export interface Conversation {
  id: string;
  kind: "group" | "direct";
  title?: string | null;
  unread?: number;
  /** From `GET …/conversations`. */
  last?: LastMessage | null;
  /** Set by the realtime bridge when a `msg` frame arrives. */
  lastMessage?: ChatMessage | null;
  members?: ChatMember[];
}

export interface MessagePage {
  items: ChatMessage[];
  nextCursor?: string | null;
}

export const MESSAGE_PAGE = 50;
/** FR-CHAT-06: at most 500 messages per conversation in memory (10 pages of 50). */
export const MAX_PAGES = 10;

/** Newest of the server summary and a message the bridge put on the row. */
export function latestOf(c: Conversation): LastMessage | null {
  const a = c.last ?? null;
  const b = c.lastMessage ?? null;
  if (!b) return a;
  if (!a) return b;
  return b.createdAt > a.createdAt || (b.createdAt === a.createdAt && b.id > a.id) ? b : a;
}

/** The group "সবাই" first (FR-CHAT-01), then by last message time, newest first. */
export function sortConversations(list: Conversation[]): Conversation[] {
  const time = (c: Conversation) => latestOf(c)?.createdAt ?? "";
  return [...list].sort((x, y) => {
    if (x.kind !== y.kind) return x.kind === "group" ? -1 : 1;
    return time(y).localeCompare(time(x));
  });
}

/** Accepts the `{ totalUnread, items }` contract (T-COMM-04) or a bare array; the cache holds the array. */
export function normalizeConversations(data: unknown): Conversation[] {
  const items = Array.isArray(data) ? data : ((data as { items?: unknown } | null)?.items ?? []);
  return Array.isArray(items) ? (items as Conversation[]) : [];
}

export function conversationsQuery(familyId: string) {
  return queryOptions({
    queryKey: qk.family(familyId).conversations(),
    queryFn: async () => normalizeConversations(await api<unknown>(`/v1/families/${familyId}/conversations`)),
  });
}

export function useConversations(familyId: string) {
  return useQuery({ ...conversationsQuery(familyId), select: sortConversations });
}

/** Opens (or returns) the 1:1 conversation with a member (FR-CHAT-01). */
export function useOpenDirect(familyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (withUserId: string) =>
      api<{ id: string }>(`/v1/families/${familyId}/conversations`, { body: { withUserId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.family(familyId).conversations(), exact: true }),
  });
}

function pending(m: OutgoingMessage): ChatMessage {
  return {
    id: m.id,
    clientId: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    kind: "text",
    body: m.body,
    createdAt: m.queuedAt,
    status: m.failed ? "failed" : "sending",
  };
}

function pendingMedia(n: MediaNote): ChatMessage {
  return {
    id: n.id,
    clientId: n.id,
    conversationId: n.conversationId,
    senderId: n.senderId,
    kind: n.kind,
    body: null,
    media: { durationMs: n.durationMs },
    localBlob: n.blob,
    createdAt: n.queuedAt,
    status: n.failed ? "failed" : "sending",
  };
}

/**
 * Server pages (newest first) plus outbox entries, oldest first, each message once: a row is the same
 * message as another when its id or client id matches (own send echoed back over the socket).
 */
export function mergeMessages(
  pages: MessagePage[] | undefined,
  queued: OutgoingMessage[],
  media: MediaNote[] = [],
): ChatMessage[] {
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const page of pages ?? []) {
    for (const m of page.items ?? []) {
      if (seen.has(m.id) || (m.clientId && seen.has(m.clientId))) continue;
      seen.add(m.id);
      if (m.clientId) seen.add(m.clientId);
      out.push(m);
    }
  }
  out.reverse();
  const waiting = [...queued.map(pending), ...media.map(pendingMedia)].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  for (const q of waiting) if (!seen.has(q.id)) out.push(q);
  return out;
}

/** History of one conversation, newest page first, 50 per page (SRS §8.2), merged with the outbox. */
export function useMessages(familyId: string, conversationId: string) {
  const query = useInfiniteQuery({
    queryKey: qk.family(familyId).messages(conversationId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: String(MESSAGE_PAGE) });
      if (pageParam) q.set("cursor", pageParam);
      return api<MessagePage>(`/v1/conversations/${conversationId}/messages?${q}`);
    },
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    maxPages: MAX_PAGES,
  });
  const queued = useChatOutbox(conversationId);
  const media = useMediaOutbox(conversationId);
  const messages = useMemo(() => mergeMessages(query.data?.pages, queued, media), [query.data, queued, media]);
  return { ...query, messages };
}

/** Puts a stored message into the thread cache and the conversation row. */
export function storeSentMessage(qc: QueryClient, familyId: string, row: ChatMessage): void {
  const keys = qk.family(familyId);
  qc.setQueryData(keys.messages(row.conversationId), (d: unknown) =>
    prependItem(d, row as ChatMessage & Record<string, unknown>),
  );
  qc.setQueryData(keys.conversations(), (d: unknown) =>
    Array.isArray(d)
      ? (d as Conversation[]).map((c) => (c.id === row.conversationId ? { ...c, lastMessage: row } : c))
      : d,
  );
}

function asRow(m: OutgoingMessage, row: unknown): ChatMessage {
  const r = (row && typeof row === "object" ? row : {}) as Partial<ChatMessage>;
  return {
    ...r,
    id: r.id ?? m.id,
    clientId: r.clientId ?? m.id,
    conversationId: r.conversationId ?? m.conversationId,
    senderId: r.senderId ?? m.senderId,
    kind: r.kind ?? "text",
    body: r.body ?? m.body,
    createdAt: r.createdAt ?? new Date().toISOString(),
  };
}

/** The thread row for a confirmed voice/video note (T-WEB-34); the server's row wins where present. */
export function mediaRow(
  n: Pick<MediaNote, "id" | "conversationId" | "senderId" | "kind" | "durationMs">,
  row: unknown,
): ChatMessage {
  const r = (row && typeof row === "object" ? row : {}) as Partial<ChatMessage>;
  return {
    ...r,
    id: r.id ?? n.id,
    clientId: r.clientId ?? n.id,
    conversationId: r.conversationId ?? n.conversationId,
    senderId: r.senderId ?? n.senderId,
    kind: r.kind ?? n.kind,
    body: r.body ?? null,
    media: r.media ?? { durationMs: n.durationMs },
    createdAt: r.createdAt ?? new Date().toISOString(),
  };
}

/** Send, retry and flush through the outbox; stored rows go straight into the thread cache. */
export function useChatSender(familyId: string) {
  const qc = useQueryClient();
  const flush = useCallback(async () => {
    const [text, media] = await Promise.all([
      flushChatOutbox({ onSent: (m, row) => storeSentMessage(qc, m.familyId, asRow(m, row)) }).catch(() => 0),
      flushMediaOutbox({ onSent: (n, row) => storeSentMessage(qc, n.familyId, mediaRow(n, row)) }).catch(() => 0),
    ]);
    return text + media;
  }, [qc]);
  const send = useCallback(
    async (conversationId: string, body: string, senderId: string | null) => {
      await enqueueMessage({ id: uuidv7(), familyId, conversationId, body, senderId });
      await flush();
    },
    [familyId, flush],
  );
  const retry = useCallback(
    (id: string) => {
      retryMessage(id);
      retryMediaNote(id);
      void flush();
    },
    [flush],
  );
  return useMemo(() => ({ send, retry, flush }), [send, retry, flush]);
}

/**
 * Sends the chat outbox now, whenever the browser comes back online, and whenever the socket
 * (re)opens (FR-CHAT-06). Mounted by the chat screens.
 */
export function useChatOutboxSync(familyId: string) {
  const { flush } = useChatSender(familyId);
  const { status } = useRealtime();
  useEffect(() => {
    const run = () => void flush();
    if (status !== "connecting") run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, [flush, status]);
}

/** Marks the thread read up to the newest message from someone else, debounced 500 ms (FR-CHAT-03). */
export function useMarkRead(familyId: string, conversationId: string, messages: ChatMessage[], meId: string | null) {
  const qc = useQueryClient();
  const lastSent = useRef<string>("");
  const newest = [...messages].reverse().find((m) => !m.status);
  const upTo = newest && newest.senderId !== meId ? newest.id : null;
  useEffect(() => {
    if (!upTo || upTo <= lastSent.current) return;
    const timer = setTimeout(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      lastSent.current = upTo;
      void api(`/v1/conversations/${conversationId}/read`, { body: { upTo } }).catch(() => {
        lastSent.current = "";
      });
      qc.setQueryData(qk.family(familyId).conversations(), (d: unknown) =>
        Array.isArray(d) ? (d as Conversation[]).map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)) : d,
      );
    }, 500);
    return () => clearTimeout(timer);
  }, [qc, familyId, conversationId, upTo]);
}

/** Delete own message for everyone within 24 h (FR-CHAT-07); the cache keeps a tombstone. */
export function useDeleteMessage(familyId: string, conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/messages/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => {
      const deletedAt = new Date().toISOString();
      qc.setQueryData(qk.family(familyId).messages(conversationId), (d: unknown) => {
        const data = d as { pages?: MessagePage[]; pageParams?: unknown[] } | undefined;
        if (!data?.pages) return d;
        return {
          ...data,
          pages: data.pages.map((p) => ({
            ...p,
            items: p.items.map((m) => (m.id === id ? { ...m, body: null, media: null, deletedAt } : m)),
          })),
        };
      });
    },
  });
}

/** May the sender still delete this message (24 h, FR-CHAT-07)? */
export function canDelete(m: ChatMessage, meId: string | null, now = Date.now()): boolean {
  return (
    !!meId &&
    m.senderId === meId &&
    !m.status &&
    !m.deletedAt &&
    m.kind !== "system" &&
    now - new Date(m.createdAt).getTime() < 24 * 3_600_000
  );
}
