import { api } from "@/lib/api/client";
import { isSessionExpired } from "@/lib/api/errors";
import { backoffDelay } from "./backoff";
import { parseServerFrame, type ClientFrame, type FrameOf, type ServerFrame, type ServerFrameType } from "./protocol";

export type RealtimeStatus = "connecting" | "open" | "closed";

export const PING_INTERVAL_MS = 25_000;
export const PONG_TIMEOUT_MS = 10_000;
export const ACK_TIMEOUT_MS = 8_000;
export const QUEUE_MAX = 50;
export const HIDDEN_PAUSE_MS = 5 * 60_000;
/** Close code the server uses for a missing, late or rejected `auth` frame (SRS §5.4). */
export const CLOSE_UNAUTHORIZED = 4401;
const CLOSE_NORMAL = 1000;
const CLOSE_PONG_TIMEOUT = 4000;

/** The subset of the browser `WebSocket` this class uses, so tests can pass a fake. */
export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

type VisibilityDoc = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/** A client→server frame before the socket adds the envelope `id` and `ts`. */
export type OutgoingFrame = ClientFrame extends infer F
  ? F extends ClientFrame
    ? Omit<F, "id" | "ts"> & { id?: string }
    : never
  : never;

export interface RealtimeSocketOptions {
  /** `NEXT_PUBLIC_WS_URL`, e.g. `wss://api.example.com/v1/ws`. */
  url: string;
  familyId: string;
  /** Access token for the `auth` frame; defaults to `GET /api/auth/ws-token`. */
  getToken?: () => Promise<string>;
  /** Called once after a 4401 close; defaults to `POST /api/auth/refresh` then `getToken`. */
  refreshToken?: () => Promise<string>;
  /** A second 4401 in a row, or a token request that answers `session_expired`. */
  onSessionExpired?: () => void;
  deviceId?: string;
  createSocket?: (url: string) => WebSocketLike;
  random?: () => number;
  /** Visibility source; `null` disables pausing (tests, Node). */
  doc?: VisibilityDoc | null;
}

export class RealtimeError extends Error {
  constructor(
    public code: string,
    message = code,
  ) {
    super(message);
    this.name = "RealtimeError";
  }
}

const DEVICE_KEY = "ap_device";

/** Stable per-browser id for the `auth` frame. Not sensitive, so `localStorage` is fine. */
export function getDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

async function fetchWsToken(): Promise<string> {
  return (await api<{ token: string }>("/api/auth/ws-token")).token;
}

async function refreshWsToken(): Promise<string> {
  await api("/api/auth/refresh", { method: "POST" });
  return fetchWsToken();
}

interface Pending {
  resolve: () => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type Handler = (frame: ServerFrame) => void;

/**
 * One WebSocket per active family (SRS §5.4): auth within 5 s, ping/pong heartbeat, reconnect with
 * back-off and jitter (SRS §8.5), in-order queue while not open, and promise-based acks.
 */
export class RealtimeSocket {
  private readonly opts: Required<Omit<RealtimeSocketOptions, "doc" | "onSessionExpired">> &
    Pick<RealtimeSocketOptions, "onSessionExpired">;
  private readonly doc: VisibilityDoc | null;
  private ws: WebSocketLike | null = null;
  private status: RealtimeStatus = "closed";
  private generation = 0;
  private attempt = 0;
  private refreshedAfter4401 = false;
  private everOpened = false;
  private stopped = true;
  private paused = false;
  private queue: Array<{ id: string; data: string }> = [];
  private pending = new Map<string, Pending>();
  private handlers = new Map<string, Set<Handler>>();
  private statusHandlers = new Set<(s: RealtimeStatus) => void>();
  private openHandlers = new Set<(reconnect: boolean) => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RealtimeSocketOptions) {
    const getToken = options.getToken ?? fetchWsToken;
    this.opts = {
      url: options.url,
      familyId: options.familyId,
      getToken,
      refreshToken: options.refreshToken ?? (options.getToken ? getToken : refreshWsToken),
      onSessionExpired: options.onSessionExpired,
      deviceId: options.deviceId ?? getDeviceId(),
      createSocket: options.createSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike),
      random: options.random ?? Math.random,
    };
    this.doc = options.doc === undefined ? (typeof document === "undefined" ? null : document) : options.doc;
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  connect(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.paused = false;
    this.doc?.addEventListener("visibilitychange", this.onVisibility);
    void this.open(this.opts.getToken);
  }

  /** Stops for good: no reconnect, pending acks rejected, queue dropped. */
  close(): void {
    this.stopped = true;
    this.doc?.removeEventListener("visibilitychange", this.onVisibility);
    this.clearTimer("hiddenTimer");
    this.clearTimer("reconnectTimer");
    this.dropSocket(CLOSE_NORMAL, "client close");
    this.queue = [];
    for (const [id] of this.pending) this.settle(id, new RealtimeError("closed"));
    this.setStatus("closed");
  }

  /**
   * Sends a frame (queued while not open, max 50, oldest dropped). With `{ack:true}` the promise
   * resolves on `ack` with the same id and rejects on `err` or after 8 s.
   */
  send(frame: OutgoingFrame, options: { ack?: boolean } = {}): Promise<void> {
    const id = frame.id ?? crypto.randomUUID();
    const data = JSON.stringify({ ...frame, id, ts: new Date().toISOString() });
    let result: Promise<void> = Promise.resolve();
    if (options.ack) {
      result = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => this.settle(id, new RealtimeError("ack_timeout")), ACK_TIMEOUT_MS);
        this.pending.set(id, { resolve, reject, timer });
      });
    }
    if (this.status === "open" && this.ws) {
      this.ws.send(data);
    } else {
      this.queue.push({ id, data });
      if (this.queue.length > QUEUE_MAX) {
        const dropped = this.queue.shift()!;
        this.settle(dropped.id, new RealtimeError("queue_full"));
      }
    }
    return result;
  }

  on<T extends ServerFrameType>(type: T | "*", handler: (frame: FrameOf<T>) => void): () => void {
    const set = this.handlers.get(type) ?? new Set<Handler>();
    this.handlers.set(type, set);
    set.add(handler as Handler);
    return () => set.delete(handler as Handler);
  }

  onStatus(handler: (s: RealtimeStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  /** Fires after each successful open; `reconnect` is true from the second open on (catch-up, SRS §8.5). */
  onOpen(handler: (reconnect: boolean) => void): () => void {
    this.openHandlers.add(handler);
    return () => this.openHandlers.delete(handler);
  }

  // ---- connection lifecycle ----

  private async open(tokenSource: () => Promise<string>): Promise<void> {
    const gen = ++this.generation;
    this.setStatus("connecting");
    let token: string;
    try {
      token = await tokenSource();
    } catch (e) {
      if (gen !== this.generation || this.stopped) return;
      if (isSessionExpired(e)) this.expire();
      else this.scheduleReconnect();
      return;
    }
    if (gen !== this.generation || this.stopped || this.paused) return;

    const ws = this.opts.createSocket(this.opts.url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      // The auth frame goes first, as soon as the socket opens (server limit: 5 s).
      ws.send(JSON.stringify({ t: "auth", token, deviceId: this.opts.deviceId, familyId: this.opts.familyId }));
      this.attempt = 0;
      this.setStatus("open");
      this.startHeartbeat();
      for (const { data } of this.queue.splice(0)) ws.send(data);
      const reconnect = this.everOpened;
      this.everOpened = true;
      this.openHandlers.forEach((h) => h(reconnect));
    };
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.receive(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.ws === ws) this.handleClose(ev.code);
    };
    ws.onerror = () => {
      // A close event always follows; reconnect is handled there.
    };
  }

  private handleClose(code: number): void {
    this.ws = null;
    this.stopHeartbeat();
    if (this.stopped || this.paused) {
      this.setStatus("closed");
      return;
    }
    if (code === CLOSE_UNAUTHORIZED) {
      if (this.refreshedAfter4401) {
        this.expire();
        return;
      }
      this.refreshedAfter4401 = true;
      void this.open(this.opts.refreshToken);
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.paused) return;
    this.setStatus("closed");
    this.clearTimer("reconnectTimer");
    const delay = backoffDelay(this.attempt++, this.opts.random);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.open(this.opts.getToken);
    }, delay);
  }

  private expire(): void {
    this.close();
    this.opts.onSessionExpired?.();
  }

  private dropSocket(code: number, reason: string): void {
    this.generation++;
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  // ---- frames ----

  private receive(raw: unknown): void {
    const frame = parseServerFrame(raw);
    if (!frame) return;
    // Any accepted frame proves the token was good, so the next 4401 may refresh again.
    this.refreshedAfter4401 = false;
    if (frame.t === "pong") this.clearTimer("pongTimer");
    if (frame.t === "ack") this.settle(frame.id, null);
    if (frame.t === "err" && frame.id) this.settle(frame.id, new RealtimeError(frame.code, frame.message));
    this.handlers.get(frame.t)?.forEach((h) => h(frame));
    this.handlers.get("*")?.forEach((h) => h(frame));
  }

  private settle(id: string, error: Error | null): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (error) p.reject(error);
    else p.resolve();
  }

  // ---- heartbeat ----

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (!this.pongTimer) this.pongTimer = setTimeout(this.onPongTimeout, PONG_TIMEOUT_MS);
      this.ws?.send(JSON.stringify({ t: "ping" }));
    }, PING_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    this.clearTimer("pingTimer");
    this.clearTimer("pongTimer");
  }

  private onPongTimeout = (): void => {
    this.pongTimer = null;
    this.dropSocket(CLOSE_PONG_TIMEOUT, "pong timeout");
    this.scheduleReconnect();
  };

  // ---- visibility ----

  private onVisibility = (): void => {
    if (!this.doc) return;
    if (this.doc.hidden) {
      if (!this.hiddenTimer) this.hiddenTimer = setTimeout(this.pause, HIDDEN_PAUSE_MS);
      return;
    }
    this.clearTimer("hiddenTimer");
    if (this.paused && !this.stopped) {
      this.paused = false;
      this.attempt = 0;
      void this.open(this.opts.getToken);
    }
  };

  private pause = (): void => {
    this.hiddenTimer = null;
    if (this.stopped || !this.doc?.hidden) return;
    this.paused = true;
    this.clearTimer("reconnectTimer");
    this.dropSocket(CLOSE_NORMAL, "hidden");
    this.setStatus("closed");
  };

  // ---- helpers ----

  private setStatus(s: RealtimeStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.statusHandlers.forEach((h) => h(s));
  }

  private clearTimer(name: "reconnectTimer" | "pingTimer" | "pongTimer" | "hiddenTimer"): void {
    const t = this[name];
    if (t === null) return;
    if (name === "pingTimer") clearInterval(t);
    else clearTimeout(t);
    this[name] = null;
  }
}
