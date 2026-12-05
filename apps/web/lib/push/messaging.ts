/**
 * Web push token lifecycle (FR-NOT-01, FR-AUTH-11 web): Firebase web token → device registry.
 *
 * FCM sits behind the `PushTokenSource` port; the Firebase SDK is loaded only by `firebaseTokenSource`, so
 * tests and builds without keys never touch it. Without the `NEXT_PUBLIC_FIREBASE_*` / `NEXT_PUBLIC_VAPID_KEY`
 * keys the feature is off and nothing is shown.
 */
import { api } from "@/lib/api/client";
import { getDeviceId } from "@/lib/realtime/socket";
import { pushPermission, type PushPermission } from "./permission";
import { registerMessagingWorker } from "./register";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId: string;
  appId: string;
}

export interface PushConfig {
  firebase: FirebaseWebConfig;
  vapidKey: string;
}

/** The FCM port: a real Firebase adapter in the browser, a fake in tests. */
export interface PushTokenSource {
  getToken(): Promise<string | null>;
  deleteToken(): Promise<void>;
}

type Env = Record<string, string | undefined>;

// Next inlines NEXT_PUBLIC_* only for literal `process.env.X` reads.
const BUILD_ENV: Env = {
  NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  NEXT_PUBLIC_FIREBASE_APP_ID: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  NEXT_PUBLIC_VAPID_KEY: process.env.NEXT_PUBLIC_VAPID_KEY,
};

/** Reads the web-push keys; `null` (feature hidden) when any required key is missing. */
export function readPushConfig(env: Env = BUILD_ENV): PushConfig | null {
  const v = (k: string) => env[k]?.trim() || undefined;
  const apiKey = v("NEXT_PUBLIC_FIREBASE_API_KEY");
  const projectId = v("NEXT_PUBLIC_FIREBASE_PROJECT_ID");
  const messagingSenderId = v("NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID");
  const appId = v("NEXT_PUBLIC_FIREBASE_APP_ID");
  const vapidKey = v("NEXT_PUBLIC_VAPID_KEY");
  if (!apiKey || !projectId || !messagingSenderId || !appId || !vapidKey) return null;
  return {
    firebase: {
      apiKey,
      projectId,
      messagingSenderId,
      appId,
      authDomain: v("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN"),
      storageBucket: v("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET"),
    },
    vapidKey,
  };
}

/** Real adapter: Firebase app + `getToken(messaging, {vapidKey, serviceWorkerRegistration})`. */
export function firebaseTokenSource(config: PushConfig): PushTokenSource {
  const messaging = async () => {
    const [{ getApps, initializeApp }, fm] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
    if (!(await fm.isSupported())) return null;
    const app = getApps().find((a) => a.name === "amar-poribar") ?? initializeApp(config.firebase, "amar-poribar");
    return { fm, m: fm.getMessaging(app) };
  };
  return {
    async getToken() {
      const sw = await registerMessagingWorker();
      const got = sw ? await messaging() : null;
      if (!sw || !got) return null;
      return (await got.fm.getToken(got.m, { vapidKey: config.vapidKey, serviceWorkerRegistration: sw })) || null;
    },
    async deleteToken() {
      const got = await messaging();
      if (got) await got.fm.deleteToken(got.m);
    },
  };
}

const STATE_KEY = "ap_push_state";
const CHECK_EVERY_MS = 86_400_000;

interface PushState {
  token: string;
  checkedAt: number;
}

function readState(): PushState | null {
  try {
    const s = JSON.parse(window.localStorage.getItem(STATE_KEY) ?? "null") as PushState | null;
    return s && typeof s.token === "string" && typeof s.checkedAt === "number" ? s : null;
  } catch {
    return null;
  }
}

function writeState(s: PushState | null): void {
  try {
    if (s) window.localStorage.setItem(STATE_KEY, JSON.stringify(s));
    else window.localStorage.removeItem(STATE_KEY);
  } catch {
    // Private mode: the token is simply checked again next time.
  }
}

function currentLocale(): string {
  const m = typeof document === "undefined" ? null : /(?:^|;\s*)ap_loc=([^;]+)/.exec(document.cookie);
  return m?.[1] === "en" ? "en" : "bn";
}

export interface PushDeps {
  config?: PushConfig | null;
  source?: PushTokenSource;
  now?: Date;
}

export type RegisterResult = "registered" | "disabled" | "failed" | Exclude<PushPermission, "granted">;

function resolve(deps: PushDeps): { config: PushConfig | null; source: PushTokenSource | null; now: Date } {
  const config = deps.config === undefined ? readPushConfig() : deps.config;
  return {
    config,
    source: deps.source ?? (config ? firebaseTokenSource(config) : null),
    now: deps.now ?? new Date(),
  };
}

/**
 * Gets the FCM token and registers it: `PUT /v1/me/devices/:deviceId {platform:"web", fcmToken, appVersion, locale}`.
 * Never asks for permission itself (that is `PushPrompt`'s job).
 */
export async function registerPush(deps: PushDeps = {}): Promise<RegisterResult> {
  const { config, source, now } = resolve(deps);
  if (!config || !source) return "disabled";
  const permission = pushPermission();
  if (permission !== "granted") return permission;
  try {
    const token = await source.getToken();
    if (!token) return "failed";
    await api(`/v1/me/devices/${encodeURIComponent(getDeviceId())}`, {
      method: "PUT",
      body: {
        platform: "web",
        fcmToken: token,
        appVersion: process.env.NEXT_PUBLIC_BUILD_ID || "web",
        locale: currentLocale(),
      },
    });
    writeState({ token, checkedAt: now.getTime() });
    return "registered";
  } catch {
    return "failed";
  }
}

/**
 * The web SDK has no `onTokenRefresh`; once a day the token is fetched again and re-registered. `off` when this
 * browser never registered (or logged out), `fresh` when checked within the last day.
 */
export async function refreshPushToken(deps: PushDeps = {}): Promise<RegisterResult | "fresh" | "off"> {
  const state = readState();
  if (!state) return "off";
  const now = deps.now ?? new Date();
  if (now.getTime() - state.checkedAt < CHECK_EVERY_MS) return "fresh";
  return registerPush({ ...deps, now });
}

/** On logout: `DELETE /v1/me/devices/:deviceId` and drop the FCM token (best effort, never throws). */
export async function unregisterPush(deps: PushDeps = {}): Promise<void> {
  const state = readState();
  writeState(null);
  if (!state) return;
  const { source } = resolve(deps);
  await api(`/v1/me/devices/${encodeURIComponent(getDeviceId())}`, { method: "DELETE" }).catch(() => undefined);
  await source?.deleteToken().catch(() => undefined);
}
