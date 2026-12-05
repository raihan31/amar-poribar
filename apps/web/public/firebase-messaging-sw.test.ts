import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VIBRATION_PATTERNS } from "@/lib/comms/vibration";
import { PUSH_MESSAGE_TYPE } from "@/lib/push/register";

const source = readFileSync(join(__dirname, "firebase-messaging-sw.js"), "utf8");

type Listener = (event: FakeEvent) => void;
interface FakeEvent {
  data?: { json: () => unknown };
  notification?: FakeNotification;
  action?: string;
  waitUntil: (p: Promise<unknown>) => void;
}
interface FakeNotification {
  title: string;
  data?: { url?: string; nudgeId?: string; callId?: string };
  close: () => void;
}
interface FakeClient {
  url: string;
  focused: boolean;
  visibilityState: "visible" | "hidden";
  postMessage: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

/** Runs the worker script against a fake `self` and returns handles to drive it. */
function loadWorker(windows: Partial<FakeClient>[] = []) {
  const listeners: Record<string, Listener[]> = {};
  const pending: Promise<unknown>[] = [];
  const clients: FakeClient[] = windows.map((w) => ({
    url: "http://localhost:3000/",
    focused: false,
    visibilityState: "hidden",
    postMessage: vi.fn(),
    focus: vi.fn(async function (this: FakeClient) {
      return this;
    }),
    navigate: vi.fn(async () => null),
    ...w,
  }));
  const self = {
    location: { origin: "http://localhost:3000", href: "http://localhost:3000/firebase-messaging-sw.js" },
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    registration: { showNotification: vi.fn(async () => undefined) },
    clients: {
      matchAll: vi.fn(async () => clients),
      openWindow: vi.fn(async () => null),
    },
    fetch: vi.fn(async () => new Response("{}", { status: 200 })),
    skipWaiting: vi.fn(),
  };
  new Function("self", source)(self);
  const fire = async (type: string, event: Omit<FakeEvent, "waitUntil">) => {
    for (const fn of listeners[type] ?? []) fn({ ...event, waitUntil: (p) => pending.push(p) });
    await Promise.all(pending.splice(0));
  };
  const push = (data: Record<string, string>) =>
    fire("push", { data: { json: () => ({ data, from: "1234", fcmMessageId: "m1" }) } });
  return { self, clients, fire, push };
}

const nudge = {
  kind: "nudge",
  v: "1",
  inboxId: "in-1",
  nudgeId: "ndg-1",
  senderId: "u-abbu",
  senderName: "আব্বু",
  phraseId: "come_eat",
  phrase: "খেতে আসুন",
  intensity: "medium",
  quiet: "0",
};

describe("firebase-messaging-sw", () => {
  let w: ReturnType<typeof loadWorker>;
  beforeEach(() => {
    w = loadWorker();
  });

  it("nudge shows persistent vibrating notification", async () => {
    await w.push(nudge);
    expect(w.self.registration.showNotification).toHaveBeenCalledTimes(1);
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "খেতে আসুন",
      expect.objectContaining({
        body: "আব্বু আপনাকে কম্পন দিয়েছেন",
        vibrate: VIBRATION_PATTERNS.medium,
        requireInteraction: true,
        tag: "ndg-1",
        data: expect.objectContaining({ url: "/buzz?nudge=ndg-1", nudgeId: "ndg-1" }),
        actions: [{ action: "coming", title: "আসছি" }],
      }),
    );
  });

  it("nudge accepts the task's `type` key and the strong pattern", async () => {
    await w.push({ type: "nudge", nudgeId: "n2", phrase: "ফোন ধরো", intensity: "strong" });
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "ফোন ধরো",
      expect.objectContaining({ vibrate: VIBRATION_PATTERNS.strong, tag: "n2" }),
    );
  });

  it("quiet hours nudge is silent", async () => {
    await w.push({ ...nudge, quiet: "1" });
    const [, opts] = w.self.registration.showNotification.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(opts.silent).toBe(true);
    expect(opts.vibrate).toBeUndefined();
  });

  it("focused client suppresses notification", async () => {
    w = loadWorker([{ focused: true, visibilityState: "visible" }]);
    await w.push(nudge);
    expect(w.self.registration.showNotification).not.toHaveBeenCalled();
    expect(w.clients[0]!.postMessage).toHaveBeenCalledWith({ type: PUSH_MESSAGE_TYPE, data: nudge });
  });

  it("a hidden tab still gets the notification", async () => {
    w = loadWorker([{ focused: false, visibilityState: "hidden" }]);
    await w.push(nudge);
    expect(w.self.registration.showNotification).toHaveBeenCalledTimes(1);
  });

  it("call rings with answer and decline actions", async () => {
    await w.push({ kind: "call_incoming", callId: "c-1", callerName: "তানভীর" });
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "তানভীর ভিডিও কল করছেন",
      expect.objectContaining({
        requireInteraction: true,
        tag: "call-c-1",
        data: expect.objectContaining({ url: "/call/c-1", callId: "c-1" }),
        actions: [
          { action: "answer", title: "ধরুন" },
          { action: "decline", title: "রাখুন" },
        ],
      }),
    );
  });

  it("message shows a truncated body and opens the conversation", async () => {
    const long = "ক".repeat(200);
    await w.push({ kind: "message", conversationId: "cv-1", messageId: "m-1", senderName: "আম্মু", preview: long });
    const [title, opts] = w.self.registration.showNotification.mock.calls[0] as unknown as [
      string,
      { body: string; data: { url: string } },
    ];
    expect(title).toBe("আম্মু");
    expect(Array.from(opts.body).length).toBeLessThanOrEqual(80);
    expect(opts.body.endsWith("…")).toBe(true);
    expect(opts.data.url).toBe("/chat/cv-1");
  });

  it("other kinds show a generic inbox notification", async () => {
    await w.push({ kind: "budget_threshold", budgetId: "b-1", inboxId: "in-9" });
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "আমার পরিবার",
      expect.objectContaining({ body: "নতুন খবর আছে", data: expect.objectContaining({ url: "/notifications" }) }),
    );
  });

  it("click focuses an existing window and navigates it", async () => {
    w = loadWorker([{ url: "http://localhost:3000/list" }]);
    const close = vi.fn();
    await w.fire("notificationclick", { notification: { title: "x", data: { url: "/buzz?nudge=ndg-1" }, close } });
    expect(close).toHaveBeenCalled();
    expect(w.clients[0]!.focus).toHaveBeenCalled();
    expect(w.clients[0]!.navigate).toHaveBeenCalledWith("/buzz?nudge=ndg-1");
    expect(w.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("click opens the url when no window exists", async () => {
    await w.fire("notificationclick", { notification: { title: "x", data: { url: "/chat/cv-1" }, close: vi.fn() } });
    expect(w.self.clients.openWindow).toHaveBeenCalledWith("/chat/cv-1");
  });

  it("coming action replies through the API with the cookie", async () => {
    await w.fire("notificationclick", {
      action: "coming",
      notification: { title: "x", data: { url: "/buzz?nudge=ndg-1", nudgeId: "ndg-1" }, close: vi.fn() },
    });
    expect(w.self.fetch).toHaveBeenCalledWith(
      "/api/proxy/v1/nudges/ndg-1/reply",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        headers: expect.objectContaining({ "x-ap-csrf": "1", "content-type": "application/json" }),
        body: JSON.stringify({ reply: "coming" }),
      }),
    );
    expect(w.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("answer action opens the call screen", async () => {
    await w.fire("notificationclick", {
      action: "answer",
      notification: { title: "x", data: { url: "/call/c-1", callId: "c-1" }, close: vi.fn() },
    });
    expect(w.self.clients.openWindow).toHaveBeenCalledWith("/call/c-1?answer=1");
  });

  it("decline action only closes the notification", async () => {
    const close = vi.fn();
    await w.fire("notificationclick", {
      action: "decline",
      notification: { title: "x", data: { url: "/call/c-1", callId: "c-1" }, close },
    });
    expect(close).toHaveBeenCalled();
    expect(w.self.clients.openWindow).not.toHaveBeenCalled();
    expect(w.self.fetch).not.toHaveBeenCalled();
  });

  it("garbage payload is ignored", async () => {
    await w.fire("push", {
      data: {
        json: () => {
          throw new Error("not json");
        },
      },
    });
    await w.fire("push", {});
    expect(w.self.registration.showNotification).not.toHaveBeenCalled();
  });
});
