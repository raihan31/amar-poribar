import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGING_SW_SCOPE,
  MESSAGING_SW_URL,
  PUSH_MESSAGE_TYPE,
  onForegroundPush,
  registerMessagingWorker,
} from "./register";

function fakeContainer() {
  const target = new EventTarget();
  const reg = { scope: MESSAGING_SW_SCOPE };
  const container = {
    register: vi.fn(async () => reg),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    emit: (data: unknown) => target.dispatchEvent(new MessageEvent("message", { data })),
  };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: container });
  return { container, reg };
}

describe("push worker registration", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it("registers in its own scope so the app-shell worker stays", async () => {
    const { container, reg } = fakeContainer();
    expect(await registerMessagingWorker()).toBe(reg);
    expect(container.register).toHaveBeenCalledWith(MESSAGING_SW_URL, { scope: MESSAGING_SW_SCOPE });
    expect(MESSAGING_SW_SCOPE).not.toBe("/");
  });

  it("returns null when registration fails", async () => {
    const { container } = fakeContainer();
    container.register.mockRejectedValueOnce(new Error("insecure"));
    expect(await registerMessagingWorker()).toBeNull();
  });

  it("relays pushes the worker posts to a focused tab", () => {
    const { container } = fakeContainer();
    const seen: unknown[] = [];
    const off = onForegroundPush((d) => seen.push(d));
    container.emit({ type: PUSH_MESSAGE_TYPE, data: { kind: "nudge", nudgeId: "n1" } });
    container.emit({ type: "other", data: { kind: "x" } });
    off();
    container.emit({ type: PUSH_MESSAGE_TYPE, data: { kind: "nudge", nudgeId: "n2" } });
    expect(seen).toEqual([{ kind: "nudge", nudgeId: "n1" }]);
  });
});
