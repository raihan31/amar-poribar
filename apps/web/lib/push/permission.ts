/** Notification permission for web push (FR-NOT-01): asked once, a denial is remembered, the prompt can wait 14 days. */

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

export const DISMISS_DAYS = 14;
const DENIED_KEY = "ap_push_denied";
const DISMISSED_KEY = "ap_push_dismissed_at";

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Notifications, a service worker and the Push API are all needed; iOS Safari outside a home-screen app has none. */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "PushManager" in window &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator
  );
}

export function pushPermission(): PushPermission {
  if (!pushSupported()) return "unsupported";
  const p = window.Notification.permission;
  if (p === "granted") return "granted";
  if (p === "denied" || store()?.getItem(DENIED_KEY) === "1") return "denied";
  return "default";
}

/** Shows the browser prompt; a denial is stored so we never ask again (browsers may reset it to "default"). */
export async function requestPushPermission(): Promise<PushPermission> {
  if (!pushSupported()) return "unsupported";
  let answer: NotificationPermission;
  try {
    answer = await window.Notification.requestPermission();
  } catch {
    answer = "denied";
  }
  if (answer === "denied") store()?.setItem(DENIED_KEY, "1");
  if (answer === "granted") store()?.removeItem(DENIED_KEY);
  return answer === "granted" ? "granted" : answer === "denied" ? "denied" : "default";
}

export function dismissPushPrompt(now = new Date()): void {
  store()?.setItem(DISMISSED_KEY, String(now.getTime()));
}

/** True when the permission is still undecided and the prompt was not dismissed in the last 14 days. */
export function shouldShowPushPrompt(now = new Date()): boolean {
  if (pushPermission() !== "default") return false;
  const at = Number(store()?.getItem(DISMISSED_KEY) ?? "");
  return !(at > 0 && now.getTime() - at < DISMISS_DAYS * 86_400_000);
}
