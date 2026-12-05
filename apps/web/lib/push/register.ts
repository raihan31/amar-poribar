/**
 * Registers the push service worker and relays pushes it forwards to a focused tab.
 *
 * It gets its own scope so it never replaces the app-shell worker (`/sw.js`, scope `/`).
 */

export const MESSAGING_SW_URL = "/firebase-messaging-sw.js";
export const MESSAGING_SW_SCOPE = "/firebase-cloud-messaging-push-scope";
/** `postMessage` type the worker uses when a tab is focused (it then shows no notification). */
export const PUSH_MESSAGE_TYPE = "ap-push";

export async function registerMessagingWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(MESSAGING_SW_URL, { scope: MESSAGING_SW_SCOPE });
  } catch {
    return null;
  }
}

export type ForegroundPush = Record<string, string>;

/** Calls `cb` with the FCM data map of each push the worker hands to this (focused) tab; returns an unsubscribe. */
export function onForegroundPush(cb: (data: ForegroundPush) => void): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return () => {};
  const listener = (e: MessageEvent) => {
    const msg = e.data as { type?: unknown; data?: unknown } | null;
    if (msg?.type === PUSH_MESSAGE_TYPE && msg.data && typeof msg.data === "object") cb(msg.data as ForegroundPush);
  };
  navigator.serviceWorker.addEventListener("message", listener);
  return () => navigator.serviceWorker.removeEventListener("message", listener);
}
