import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushConfig } from "@/lib/push/messaging";

import { PushPrompt } from "./PushPrompt";

const { registerPush, refreshPushToken } = vi.hoisted(() => ({
  registerPush: vi.fn<(deps: unknown) => Promise<string>>(async () => "registered"),
  refreshPushToken: vi.fn<(deps: unknown) => Promise<string>>(async () => "off"),
}));
vi.mock("@/lib/push/messaging", async (orig) => ({
  ...(await orig<typeof import("@/lib/push/messaging")>()),
  registerPush,
  refreshPushToken,
}));

const config: PushConfig = {
  firebase: { apiKey: "k", projectId: "p", messagingSenderId: "1", appId: "a" },
  vapidKey: "v",
};

function setPermission(initial: NotificationPermission, answer: NotificationPermission = initial) {
  Object.defineProperty(window, "Notification", {
    configurable: true,
    writable: true,
    value: { permission: initial, requestPermission: vi.fn(async () => answer) },
  });
}

describe("PushPrompt", () => {
  beforeEach(() => {
    // Test reset of the prompt flags (no tokens are stored).
    // eslint-disable-next-line no-restricted-properties
    window.localStorage.clear();
    registerPush.mockClear();
    refreshPushToken.mockClear();
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: vi.fn() } });
    setPermission("default", "granted");
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "Notification");
    Reflect.deleteProperty(window, "PushManager");
  });

  it("hidden without push keys", () => {
    const { container } = render(<PushPrompt ready config={null} />);
    expect(container).toBeEmptyDOMElement();
    expect(refreshPushToken).not.toHaveBeenCalled();
  });

  it("waits for the first successful action", () => {
    const { container } = render(<PushPrompt ready={false} config={config} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("allow asks the browser and registers the device", async () => {
    render(<PushPrompt ready config={config} />);
    expect(await screen.findByRole("heading", { name: "খবর পেতে অনুমতি দিন" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "অনুমতি দিন" }));
    await waitFor(() => expect(registerPush).toHaveBeenCalledWith({ config }));
    expect(screen.queryByRole("button", { name: "অনুমতি দিন" })).not.toBeInTheDocument();
  });

  it("later hides it and it stays hidden on the next visit", async () => {
    const { unmount } = render(<PushPrompt ready config={config} />);
    await userEvent.click(await screen.findByRole("button", { name: "পরে" }));
    expect(screen.queryByRole("button", { name: "অনুমতি দিন" })).not.toBeInTheDocument();
    unmount();
    const { container } = render(<PushPrompt ready config={config} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("granted permission only refreshes the token", () => {
    setPermission("granted");
    const { container } = render(<PushPrompt ready config={config} />);
    expect(container).toBeEmptyDOMElement();
    expect(refreshPushToken).toHaveBeenCalledWith({ config });
  });
});
