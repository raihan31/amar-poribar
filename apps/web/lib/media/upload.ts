"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { api } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/errors";
import { setOutboxCount } from "@/lib/outbox/useOutboxCount";
import type { MediaKind } from "./recorder";

/**
 * Voice note and video message upload (T-WEB-34 step 6, FR-VNOTE-02, FR-VMSG-01, SRS §8.4):
 * check limits on the device (AC-21) → ask for a presigned PUT → upload the blob → confirm, which
 * creates the message (AC-20). A note that cannot go out now (offline) waits in IndexedDB
 * `outbox.media` and is sent when the browser is back online.
 */
export const LIMITS: Record<MediaKind, { maxMs: number; maxBytes: number }> = {
  voice: { maxMs: 60_000, maxBytes: 614_400 },
  video: { maxMs: 30_000, maxBytes: 8_388_608 },
};
export const THUMB_MAX_BYTES = 61_440;
/** The PUT is retried this many times after the first try. */
export const PUT_RETRIES = 3;
export const MAX_TRIES = 5;

export class MediaTooLargeError extends Error {
  constructor() {
    super("media_too_large");
    this.name = "MediaTooLargeError";
  }
}

/** Throws `MediaTooLargeError` when the recording is over the limit of its kind; no request is made. */
export function checkLimits(kind: MediaKind, durationMs: number, bytes: number): void {
  const l = LIMITS[kind];
  if (durationMs > l.maxMs || bytes > l.maxBytes) throw new MediaTooLargeError();
}

export interface PresignedPut {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  expiresAt?: string;
}

/** `POST …/voice-notes` / `…/video-messages` (T-COMM-13/14); `uploadUrl` is the short form of the task text. */
export interface PresignResponse {
  mediaId: string;
  upload?: PresignedPut;
  uploadUrl?: string;
  uploads?: { video?: PresignedPut; video_thumb?: PresignedPut };
}

export interface MediaNote {
  /** Client UUID v7: the message's `clientId`. */
  id: string;
  familyId: string;
  conversationId: string;
  senderId: string | null;
  kind: MediaKind;
  blob: Blob;
  /** Upload type, see `uploadMime`. */
  mime: string;
  durationMs: number;
  /** Video poster (JPEG), ≤ 60 KB. */
  thumb?: Blob | null;
  queuedAt: string;
  tries: number;
  failed: boolean;
}

export type PutFn = (target: PresignedPut, body: Blob, onProgress?: (fraction: number) => void) => Promise<void>;

export class UploadError extends Error {
  constructor(public status: number) {
    super(`upload failed (${status})`);
    this.name = "UploadError";
  }
}

/** PUT with `XMLHttpRequest` so progress can be shown. Sends only the headers the API signed. */
export const xhrPut: PutFn = (target, body, onProgress) =>
  new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method ?? "PUT", target.url);
    const headers = target.headers ?? { "Content-Type": body.type };
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(xhr.status)));
    xhr.onerror = () => reject(new UploadError(0));
    xhr.ontimeout = () => reject(new UploadError(0));
    xhr.send(body);
  });

type ApiFn = <T>(path: string, init?: { body?: unknown; idempotencyKey?: string }) => Promise<T>;

export interface UploadOptions {
  api?: ApiFn;
  put?: PutFn;
  onProgress?: (fraction: number) => void;
  /** Wait before PUT retry n is `retryDelayMs * n`. */
  retryDelayMs?: number;
}

async function putWithRetry(
  put: PutFn,
  target: PresignedPut,
  body: Blob,
  delay: number,
  onProgress?: (f: number) => void,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await put(target, body, onProgress);
      return;
    } catch (e) {
      if (attempt >= PUT_RETRIES) throw e;
      if (delay > 0) await new Promise((r) => setTimeout(r, delay * (attempt + 1)));
    }
  }
}

function target(res: PresignResponse, which: "video" | "video_thumb" | "main"): PresignedPut | null {
  if (which === "video_thumb") return res.uploads?.video_thumb ?? null;
  const t = res.upload ?? res.uploads?.video ?? (res.uploadUrl ? { url: res.uploadUrl } : null);
  return t;
}

/** Presign → PUT (retried) → confirm, in that order. Returns the server's message row. */
export async function uploadMediaNote(
  note: Pick<MediaNote, "id" | "conversationId" | "kind" | "blob" | "mime" | "durationMs" | "thumb">,
  options: UploadOptions = {},
): Promise<unknown> {
  const call = options.api ?? (api as ApiFn);
  const put = options.put ?? xhrPut;
  const delay = options.retryDelayMs ?? 1000;
  const bytes = note.blob.size;
  checkLimits(note.kind, note.durationMs, bytes);

  const voice = note.kind === "voice";
  const thumb = !voice && note.thumb && note.thumb.size <= THUMB_MAX_BYTES ? note.thumb : null;
  const body: Record<string, unknown> = {
    durationMs: Math.round(note.durationMs),
    bytes,
    mime: note.mime,
    clientId: note.id,
  };
  if (!voice) body.thumbBytes = thumb?.size ?? 0;

  const presign = await call<PresignResponse>(
    `/v1/conversations/${note.conversationId}/${voice ? "voice-notes" : "video-messages"}`,
    { body },
  );
  const main = target(presign, "main");
  if (!presign?.mediaId || !main) throw new UploadError(0);
  await putWithRetry(put, main, note.blob, delay, options.onProgress);
  const thumbTarget = target(presign, "video_thumb");
  if (thumb && thumbTarget) await putWithRetry(put, thumbTarget, thumb, delay);
  options.onProgress?.(1);

  return call(`/v1/${voice ? "voice-notes" : "video-messages"}/${presign.mediaId}/confirm`, {
    body: { clientId: note.id },
    idempotencyKey: note.id,
  });
}

/** Errors a retry will never fix (bad type, too large, no consent …). */
export function isPermanent(e: unknown): boolean {
  if (e instanceof MediaTooLargeError) return true;
  return e instanceof ApiProblem && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

// ---------------------------------------------------------------------------------------------
// Outbox `outbox.media`
// ---------------------------------------------------------------------------------------------

const DB_NAME = "outbox.media";
const STORE = "media";

let entries: MediaNote[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

function emit(): void {
  setOutboxCount("media", entries.length);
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
    /* the memory copy still holds it */
  } finally {
    db.close();
  }
}

export function loadMediaOutbox(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    const db = await openDb();
    if (db) {
      try {
        const stored = await new Promise<MediaNote[]>((resolve, reject) => {
          const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
          req.onsuccess = () => resolve(req.result as MediaNote[]);
          req.onerror = () => reject(req.error);
        });
        const known = new Set(entries.map((e) => e.id));
        entries = [...entries, ...stored.filter((e) => !known.has(e.id))].sort((a, b) =>
          a.queuedAt.localeCompare(b.queuedAt),
        );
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
export function resetMediaOutbox(): void {
  entries = [];
  loaded = true;
  loading = null;
  inFlight.clear();
  emit();
}

export function mediaOutbox(conversationId?: string): MediaNote[] {
  return conversationId ? entries.filter((e) => e.conversationId === conversationId) : entries;
}

async function enqueue(note: MediaNote): Promise<void> {
  if (entries.some((e) => e.id === note.id)) return;
  entries = [...entries, note];
  emit();
  await persist((s) => s.put(note));
}

function update(id: string, patch: Partial<MediaNote>): void {
  let next: MediaNote | undefined;
  entries = entries.map((e) => (e.id === id ? (next = { ...e, ...patch }) : e));
  emit();
  if (next) {
    const row = next;
    void persist((s) => s.put(row));
  }
}

export async function removeMediaNote(id: string): Promise<void> {
  entries = entries.filter((e) => e.id !== id);
  emit();
  await persist((s) => s.delete(id));
}

/** "আবার চেষ্টা" on a failed note. */
export function retryMediaNote(id: string): void {
  update(id, { tries: 0, failed: false });
}

export type SendResult = { status: "sent"; row: unknown } | { status: "queued" };

/**
 * Sends a recording now. Over the limit → throws `MediaTooLargeError` before anything is stored or
 * requested. A note that fails for a reason a retry can fix stays in the outbox (`queued`); one the
 * server refuses is dropped and the error rethrown so the screen can say so.
 */
export async function sendMediaNote(
  input: Omit<MediaNote, "queuedAt" | "tries" | "failed">,
  options: UploadOptions = {},
): Promise<SendResult> {
  checkLimits(input.kind, input.durationMs, input.blob.size);
  const note: MediaNote = { ...input, queuedAt: new Date().toISOString(), tries: 0, failed: false };
  await enqueue(note);
  inFlight.add(note.id);
  try {
    const row = await uploadMediaNote(note, options);
    await removeMediaNote(note.id);
    return { status: "sent", row };
  } catch (e) {
    if (isPermanent(e)) {
      await removeMediaNote(note.id);
      throw e;
    }
    update(note.id, { tries: 1 });
    return { status: "queued" };
  } finally {
    inFlight.delete(note.id);
  }
}

export interface FlushOptions extends UploadOptions {
  onSent?: (note: MediaNote, row: unknown) => void;
}

let flushing: Promise<number> | null = null;

/** Sends waiting notes oldest first; returns how many went out. */
export function flushMediaOutbox(options: FlushOptions = {}): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    try {
      await loadMediaOutbox();
      const blocked = new Set<string>();
      for (const note of [...entries]) {
        if (note.failed || inFlight.has(note.id) || blocked.has(note.conversationId)) continue;
        inFlight.add(note.id);
        try {
          const row = await uploadMediaNote(note, options);
          options.onSent?.(note, row);
          await removeMediaNote(note.id);
          sent += 1;
        } catch (e) {
          const tries = note.tries + 1;
          update(note.id, { tries, failed: isPermanent(e) || tries >= MAX_TRIES });
          blocked.add(note.conversationId);
        } finally {
          inFlight.delete(note.id);
        }
      }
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

const NONE: MediaNote[] = [];

/** Waiting notes of one conversation, oldest first. */
export function useMediaOutbox(conversationId: string): MediaNote[] {
  const all = useSyncExternalStore(
    subscribe,
    () => entries,
    () => NONE,
  );
  useEffect(() => {
    void loadMediaOutbox();
  }, []);
  return useMemo(() => all.filter((e) => e.conversationId === conversationId), [all, conversationId]);
}
