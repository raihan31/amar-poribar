import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DISMISS_DAYS,
  dismissPushPrompt,
  pushPermission,
  requestPushPermission,
  shouldShowPushPrompt,
} from "./permission";

type Perm = "default" | "granted" | "denied";

function fakeNotification(initial: Perm, answer: Perm = initial) {
  const N = {
    permission: initial,
    // Like a browser: the answer becomes the current permission.
    requestPermission: vi.fn(async () => (N.permission = answer)),
  };
  Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: N });
  return N;
}

const NOW = new Date("2026-12-05T10:00:00Z");

describe("push permission", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: vi.fn() } });
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "Notification");
    Reflect.deleteProperty(window, "PushManager");
  });

  it("denied is remembered", async () => {
    const N = fakeNotification("default", "denied");
    expect(shouldShowPushPrompt(NOW)).toBe(true);
    expect(await requestPushPermission()).toBe("denied");
    // Some browsers reset the permission to "default" when the prompt is closed; we still never ask again.
    N.permission = "default";
    expect(pushPermission()).toBe("denied");
    expect(shouldShowPushPrompt(NOW)).toBe(false);
  });

  it("granted is reported as granted", async () => {
    fakeNotification("default", "granted");
    expect(await requestPushPermission()).toBe("granted");
    expect(pushPermission()).toBe("granted");
  });

  it("already granted needs no prompt", () => {
    fakeNotification("granted");
    expect(shouldShowPushPrompt(NOW)).toBe(false);
  });

  it(`dismiss hides the prompt for ${DISMISS_DAYS} days`, () => {
    fakeNotification("default");
    dismissPushPrompt(NOW);
    const day = 86_400_000;
    expect(shouldShowPushPrompt(new Date(NOW.getTime() + 13 * day))).toBe(false);
    expect(shouldShowPushPrompt(new Date(NOW.getTime() + 14 * day))).toBe(true);
  });

  it("unsupported browser never shows the prompt", () => {
    expect(pushPermission()).toBe("unsupported");
    expect(shouldShowPushPrompt(NOW)).toBe(false);
  });
});
