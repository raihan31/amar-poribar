import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backoffDelay } from "./backoff";
import {
  ACK_TIMEOUT_MS,
  HIDDEN_PAUSE_MS,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  QUEUE_MAX,
  RealtimeSocket,
  type RealtimeSocketOptions,
  type WebSocketLike,
} from "./socket";

class FakeWs implements WebSocketLike {
  static all: FakeWs[] = [];
  sent: Array<Record<string, unknown>> = [];
  closedWith: number | null = null;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code = 1000) {
    this.closedWith = code;
  }
  // Server side of the fake.
  open() {
    this.onopen?.({});
  }
  push(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
  types() {
    return this.sent.map((f) => f.t);
  }
}

const last = () => FakeWs.all[FakeWs.all.length - 1]!;

function makeDoc() {
  const target = new EventTarget();
  const doc = {
    hidden: false,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    set(hidden: boolean) {
      doc.hidden = hidden;
      target.dispatchEvent(new Event("visibilitychange"));
    },
  };
  return doc;
}

function make(extra: Partial<RealtimeSocketOptions> = {}) {
  const getToken = vi.fn(async () => "tok-1");
  const refreshToken = vi.fn(async () => "tok-2");
  const onSessionExpired = vi.fn();
  const socket = new RealtimeSocket({
    url: "ws://test/v1/ws",
    familyId: "fam-1",
    deviceId: "dev-1",
    getToken,
    refreshToken,
    onSessionExpired,
    createSocket: (url) => new FakeWs(url),
    random: () => 0.5,
    doc: null,
    ...extra,
  });
  return { socket, getToken, refreshToken, onSessionExpired };
}

/** Lets the token promise resolve so the socket is created. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  FakeWs.all = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("backoff", () => {
  it("doubles from 1 s, caps at 30 s, jitter within ±20%", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => backoffDelay(n, () => 0.5))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
    expect(backoffDelay(0, () => 0)).toBe(800);
    expect(backoffDelay(0, () => 1)).toBe(1200);
    expect(backoffDelay(10, () => 1)).toBe(36000);
  });
});

describe("RealtimeSocket", () => {
  it("sends auth within 5 seconds", async () => {
    const { socket, getToken } = make();
    socket.connect();
    expect(socket.getStatus()).toBe("connecting");
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    const ws = last();
    expect(ws.url).toBe("ws://test/v1/ws");
    ws.open();
    // Synchronously on open: well inside the server's 5 s window.
    expect(ws.sent[0]).toEqual({ t: "auth", token: "tok-1", deviceId: "dev-1", familyId: "fam-1" });
    expect(socket.getStatus()).toBe("open");
    socket.close();
  });

  it("reconnects with backoff and jitter", async () => {
    const { socket } = make({ random: () => 1 }); // +20% jitter
    socket.connect();
    await flush();
    last().open();
    last().drop(1006);
    expect(socket.getStatus()).toBe("closed");
    expect(FakeWs.all).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1199);
    expect(FakeWs.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(2);

    // Second failure in a row (never opened): 2 s × 1.2.
    last().drop(1006);
    await vi.advanceTimersByTimeAsync(2399);
    expect(FakeWs.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(3);

    // A successful open resets the back-off.
    last().open();
    last().drop(1006);
    await vi.advanceTimersByTimeAsync(1200);
    expect(FakeWs.all).toHaveLength(4);
    socket.close();
  });

  it("4401 refreshes once then expires session", async () => {
    const { socket, getToken, refreshToken, onSessionExpired } = make();
    socket.connect();
    await flush();
    last().open();
    last().drop(4401);
    await flush();
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(FakeWs.all).toHaveLength(2);
    last().open();
    expect(last().sent[0]).toMatchObject({ t: "auth", token: "tok-2" });

    last().drop(4401);
    await flush();
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(socket.getStatus()).toBe("closed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWs.all).toHaveLength(2);
  });

  it("ack resolves send promise", async () => {
    const { socket } = make();
    socket.connect();
    await flush();
    const ws = last();
    ws.open();

    const ok = socket.send({ t: "msg.read", conversationId: "c1", upTo: "m9" }, { ack: true });
    const sent = ws.sent.at(-1)!;
    expect(sent).toMatchObject({ t: "msg.read", conversationId: "c1", upTo: "m9" });
    expect(typeof sent.id).toBe("string");
    expect(typeof sent.ts).toBe("string");
    ws.push({ t: "ack", id: sent.id });
    await expect(ok).resolves.toBeUndefined();

    const bad = socket.send({ t: "presence.hide", hidden: true }, { ack: true });
    ws.push({ t: "err", id: ws.sent.at(-1)!.id, code: "forbidden" });
    await expect(bad).rejects.toMatchObject({ code: "forbidden" });

    const late = socket.send({ t: "typing", conversationId: "c1" }, { ack: true });
    const assertion = expect(late).rejects.toMatchObject({ code: "ack_timeout" });
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS);
    await assertion;
    socket.close();
  });

  it("queues frames until open and flushes in order", async () => {
    const { socket } = make();
    socket.send({ t: "typing", conversationId: "a" });
    socket.connect();
    socket.send({ t: "typing", conversationId: "b" });
    await flush();
    const ws = last();
    expect(ws.sent).toEqual([]);
    socket.send({ t: "typing", conversationId: "c" });
    ws.open();
    expect(ws.types()).toEqual(["auth", "typing", "typing", "typing"]);
    expect(ws.sent.slice(1).map((f) => f.conversationId)).toEqual(["a", "b", "c"]);

    // Cap of 50: the oldest is dropped and its ack promise fails.
    ws.drop(1006);
    const first = socket.send({ t: "typing", conversationId: "x0" }, { ack: true });
    const firstFailed = expect(first).rejects.toMatchObject({ code: "queue_full" });
    for (let i = 1; i <= QUEUE_MAX; i++) socket.send({ t: "typing", conversationId: `x${i}` });
    await firstFailed;
    await vi.advanceTimersByTimeAsync(1000);
    last().open();
    const flushed = last()
      .sent.slice(1)
      .map((f) => f.conversationId);
    expect(flushed).toHaveLength(QUEUE_MAX);
    expect(flushed[0]).toBe("x1");
    expect(flushed.at(-1)).toBe(`x${QUEUE_MAX}`);
    socket.close();
  });

  it("missing pong closes socket", async () => {
    const { socket } = make();
    socket.connect();
    await flush();
    const ws = last();
    ws.open();

    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS);
    expect(ws.types().at(-1)).toBe("ping");
    ws.push({ t: "pong" });
    await vi.advanceTimersByTimeAsync(PONG_TIMEOUT_MS);
    expect(ws.closedWith).toBeNull();

    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS - PONG_TIMEOUT_MS);
    expect(ws.types().filter((t) => t === "ping")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(PONG_TIMEOUT_MS);
    expect(ws.closedWith).not.toBeNull();
    expect(socket.getStatus()).toBe("closed");

    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWs.all).toHaveLength(2);
    socket.close();
  });

  it("pauses after 5 minutes hidden and resumes when visible", async () => {
    const doc = makeDoc();
    const { socket } = make({ doc });
    socket.connect();
    await flush();
    const ws = last();
    // A healthy server answers every ping, so only the pause can close this socket.
    ws.send = (data: string) => {
      FakeWs.prototype.send.call(ws, data);
      if ((JSON.parse(data) as { t: string }).t === "ping") ws.push({ t: "pong" });
    };
    ws.open();

    doc.set(true);
    await vi.advanceTimersByTimeAsync(HIDDEN_PAUSE_MS - 1);
    expect(last().closedWith).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(last().closedWith).toBe(1000);
    expect(socket.getStatus()).toBe("closed");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeWs.all).toHaveLength(1);

    const reopened = vi.fn();
    socket.onOpen(reopened);
    doc.set(false);
    await flush();
    expect(FakeWs.all).toHaveLength(2);
    last().open();
    expect(reopened).toHaveBeenCalledWith(true);
    socket.close();
  });

  it("dispatches typed frames and ignores unknown ones", async () => {
    const { socket } = make();
    const presence = vi.fn();
    const any = vi.fn();
    socket.on("presence", presence);
    socket.on("*", any);
    socket.connect();
    await flush();
    last().open();
    last().push({ t: "presence", userId: "u2", online: true });
    last().push({ t: "something.new", x: 1 });
    last().onmessage?.({ data: "not json" });
    expect(presence).toHaveBeenCalledWith(expect.objectContaining({ userId: "u2", online: true }));
    expect(any).toHaveBeenCalledTimes(1);
    socket.close();
  });
});
