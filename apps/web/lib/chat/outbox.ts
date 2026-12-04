"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { api } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/errors";
import { setOutboxCount } from "@/lib/outbox/useOutboxCount";

/**
 * Chat outbox (FR-CHAT-06, AC-18). Every text message is written here first, keyed by its client
 * UUID v7, then sent oldest first per conversation. The same id is sent on every retry (and as the
 * `Idempotency-Key`), so the server stores it once.
 *
 * Stored in IndexedDB database `outbox.messages` (its own database, so the entry outbox's schema
 * version is untouched); falls back to memory where IndexedDB is missing.
 */
export interface OutgoingMessage {
  /** Client UUID v7; also the message's `clientId` on the server. */
  id: string;
  familyId: string;
  conversationId: string;
  body: string;
  senderId: string | null;
  queuedAt: string;
  tries: number;
  failed: boolean;
}

export const MAX_TRIES = 5;

const DB_NAME = "outbox.messages";
const STORE = "messages";

let entries: OutgoingMessage[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** UUID v7 (RFC 9562): 48-bit Unix ms timestamp then random bits, so string order is time order. */
export function uuidv7(now = Date.now()): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    b[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function order(a: OutgoingMessage, b: OutgoingMessage): number {
  return a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id);
}

function emit(): void {
  setOutboxCount("chat", entries.length);
  listeners.forEach((l) => l());
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persist(fn: (s: IDBObjectStore) => IDBRequest): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const req = fn(db.transaction(STORE, "readwrite").objectStore(STORE));
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    /* memory copy still holds it */
  } finally {
    db.close();
  }
}

/** Loads what an earlier session left behind (once). */
export function loadChatOutbox(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    const db = await openDb();
    if (db) {
      try {
        const stored = await new Promise<OutgoingMessage[]>((resolve, reject) => {
          const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
          req.onsuccess = () => resolve(req.result as OutgoingMessage[]);
          req.onerror = () => reject(req.error);
        });
        const known = new Set(entries.map((e) => e.id));
        entries = [...entries, ...stored.filter((e) => !known.has(e.id))].sort(order);
      } catch {
        /* start empty */
      } finally {
        db.close();
      }
    }
    loaded = true;
    emit();
  })();
  return loading;
}

/** Test helper. */
export function resetChatOutbox(): void {
  entries = [];
  loaded = true;
  loading = null;
  emit();
}

export function chatOutbox(conversationId?: string): OutgoingMessage[] {
  return conversationId ? entries.filter((e) => e.conversationId === conversationId) : entries;
}

/** Adds a message; an id that is already queued is not added twice (AC-18). */
export async function enqueueMessage(
  m: Omit<OutgoingMessage, "queuedAt" | "tries" | "failed"> & { queuedAt?: string },
): Promise<void> {
  if (entries.some((e) => e.id === m.id)) return;
  const entry: OutgoingMessage = { ...m, queuedAt: m.queuedAt ?? new Date().toISOString(), tries: 0, failed: false };
  entries = [...entries, entry].sort(order);
  emit();
  await persist((s) => s.put(entry));
}

function update(id: string, patch: Partial<OutgoingMessage>): void {
  let next: OutgoingMessage | undefined;
  entries = entries.map((e) => (e.id === id ? (next = { ...e, ...patch }) : e));
  emit();
  if (next) {
    const row = next;
    void persist((s) => s.put(row));
  }
}

export async function removeMessage(id: string): Promise<void> {
  entries = entries.filter((e) => e.id !== id);
  emit();
  await persist((s) => s.delete(id));
}

/** "আবার চেষ্টা": a failed message goes back into the queue with a fresh try count. */
export function retryMessage(id: string): void {
  update(id, { tries: 0, failed: false });
}

/** Client errors other than "slow down" will never succeed on retry. */
function isPermanent(e: unknown): boolean {
  return e instanceof ApiProblem && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

export type SendFn = (m: OutgoingMessage) => Promise<unknown>;

export const sendOverApi: SendFn = (m) =>
  api(`/v1/conversations/${m.conversationId}/messages`, { body: { id: m.id, body: m.body }, idempotencyKey: m.id });

export interface FlushOptions {
  send?: SendFn;
  /** Called with the server's row once a message is stored. */
  onSent?: (m: OutgoingMessage, row: unknown) => void;
}

let flushing: Promise<number> | null = null;
let again = false;

/**
 * Sends queued messages oldest first. Within a conversation it stops at the first failure so order
 * is kept; each failure counts a try, and after `MAX_TRIES` the message is marked failed and left for
 * the user to retry. Returns how many were delivered.
 */
export function flushChatOutbox(options: FlushOptions = {}): Promise<number> {
  if (flushing) {
    again = true;
    return flushing;
  }
  const send = options.send ?? sendOverApi;
  flushing = (async () => {
    let sent = 0;
    try {
      do {
        again = false;
        await loadChatOutbox();
        const blocked = new Set<string>();
        for (const m of [...entries]) {
          if (m.failed || blocked.has(m.conversationId)) continue;
          try {
            const row = await send(m);
            options.onSent?.(m, row);
            await removeMessage(m.id);
            sent += 1;
          } catch (err) {
            const tries = m.tries + 1;
            update(m.id, { tries, failed: isPermanent(err) || tries >= MAX_TRIES });
            blocked.add(m.conversationId);
          }
        }
      } while (again);
    } finally {
      flushing = null;
    }
    return sent;
  })();
  return flushing;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const NONE: OutgoingMessage[] = [];

/** Queued messages of one conversation, oldest first; re-renders on every change. */
export function useChatOutbox(conversationId: string): OutgoingMessage[] {
  const all = useSyncExternalStore(
    subscribe,
    () => entries,
    () => NONE,
  );
  useEffect(() => {
    void loadChatOutbox();
  }, []);
  return useMemo(() => all.filter((e) => e.conversationId === conversationId), [all, conversationId]);
}
