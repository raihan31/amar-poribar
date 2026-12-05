import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { readPushConfig, refreshPushToken, registerPush, unregisterPush, type PushTokenSource } from "./messaging";

const ENV = {
  NEXT_PUBLIC_FIREBASE_API_KEY: "test-api-key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "test.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "test-project",
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "test.appspot.com",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "1234",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:1234:web:abcd",
  NEXT_PUBLIC_VAPID_KEY: "test-vapid",
};
const config = readPushConfig(ENV)!;

/** Fake FCM: hands out the given tokens in order (the port the real Firebase SDK sits behind). */
function fakeFcm(...tokens: string[]): PushTokenSource & { deleted: number } {
  const queue = [...tokens];
  const src = {
    deleted: 0,
    getToken: vi.fn(async () => queue.shift() ?? tokens[tokens.length - 1] ?? null),
    deleteToken: vi.fn(async () => {
      src.deleted += 1;
    }),
  };
  return src;
}

/** Fake device registry sink on the API proxy; records every call. */
function deviceSink() {
  const calls: { method: string; deviceId: string; body: unknown }[] = [];
  server.use(
    http.put("*/api/proxy/v1/me/devices/:deviceId", async ({ params, request }) => {
      calls.push({ method: "PUT", deviceId: String(params.deviceId), body: await request.json() });
      return HttpResponse.json({ deviceId: params.deviceId });
    }),
    http.delete("*/api/proxy/v1/me/devices/:deviceId", ({ params }) => {
      calls.push({ method: "DELETE", deviceId: String(params.deviceId), body: null });
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

const NOW = new Date("2026-12-05T10:00:00Z");
const DAY = 86_400_000;

describe("web push messaging", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("ap_device", "dev-web-1");
    document.cookie = "ap_loc=bn; path=/";
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: { permission: "granted", requestPermission: vi.fn() },
    });
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: vi.fn() } });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "Notification");
    Reflect.deleteProperty(window, "PushManager");
  });

  it("registers token with web platform", async () => {
    const calls = deviceSink();
    const fcm = fakeFcm("fcm-token-1");
    expect(await registerPush({ config, source: fcm, now: NOW })).toBe("registered");
    expect(calls).toEqual([
      {
        method: "PUT",
        deviceId: "dev-web-1",
        body: { platform: "web", fcmToken: "fcm-token-1", appVersion: expect.any(String), locale: "bn" },
      },
    ]);
  });

  it("skips when keys missing", async () => {
    const calls = deviceSink();
    const fcm = fakeFcm("fcm-token-1");
    expect(readPushConfig({ ...ENV, NEXT_PUBLIC_VAPID_KEY: "" })).toBeNull();
    expect(readPushConfig({})).toBeNull();
    expect(await registerPush({ config: null, source: fcm, now: NOW })).toBe("disabled");
    expect(fcm.getToken).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("does nothing without permission", async () => {
    const calls = deviceSink();
    (window.Notification as unknown as { permission: string }).permission = "default";
    const fcm = fakeFcm("fcm-token-1");
    expect(await registerPush({ config, source: fcm, now: NOW })).toBe("default");
    expect(calls).toEqual([]);
  });

  it("checks the token once per day and re-registers a changed token", async () => {
    const calls = deviceSink();
    const fcm = fakeFcm("fcm-token-1", "fcm-token-2");
    await registerPush({ config, source: fcm, now: NOW });
    expect(await refreshPushToken({ config, source: fcm, now: new Date(NOW.getTime() + DAY / 2) })).toBe("fresh");
    expect(fcm.getToken).toHaveBeenCalledTimes(1);
    expect(await refreshPushToken({ config, source: fcm, now: new Date(NOW.getTime() + DAY + 1) })).toBe("registered");
    expect(calls.map((c) => (c.body as { fcmToken?: string } | null)?.fcmToken)).toEqual([
      "fcm-token-1",
      "fcm-token-2",
    ]);
  });

  it("logout deletes the device and the token", async () => {
    const calls = deviceSink();
    const fcm = fakeFcm("fcm-token-1");
    await registerPush({ config, source: fcm, now: NOW });
    await unregisterPush({ config, source: fcm });
    expect(calls.at(-1)).toEqual({ method: "DELETE", deviceId: "dev-web-1", body: null });
    expect(fcm.deleted).toBe(1);
    // Nothing left to refresh after logout.
    expect(await refreshPushToken({ config, source: fcm, now: new Date(NOW.getTime() + 2 * DAY) })).toBe("off");
  });
});
