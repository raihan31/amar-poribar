import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { API_URL, WEB_URL, createFamily, createUser, addMember, fetchClient } from "../fixtures/stack";
import { loginWithTokens } from "../fixtures/auth";
import { FAKES_URL, freshPhone, stackOnce } from "./stackData";

/** Where the browser can reach the object store (the API signs URLs for the Compose host name `minio`). */
export const MINIO_URL = process.env.AP_MINIO_URL ?? "http://localhost:9000";

/** The bucket the API signs for (`STORAGE_BUCKET` of the Compose file). */
const BUCKET = process.env.AP_STORAGE_BUCKET ?? "amar";

/**
 * The object store image may start without its bucket (`initialBuckets` is not honoured by every release);
 * creating a bucket that exists is harmless, so voice-note specs make sure it is there.
 */
export async function ensureBucket(): Promise<void> {
  const res = await fetch(`${MINIO_URL}/${BUCKET}`, { method: "PUT" }).catch(() => null);
  if (!res || (!res.ok && res.status !== 409)) throw new Error(`object store bucket "${BUCKET}" is not available`);
}

export interface Person {
  id: string;
  phone: string;
  name: string;
  accessToken: string;
  refreshToken: string;
  context: BrowserContext;
  page: Page;
}

export interface TwoUsers {
  familyId: string;
  /** The "সবাই" group conversation of the family. */
  conversationId: string;
  categories: Array<{ id: string; kind: string }>;
  accounts: Array<{ id: string }>;
  /** Signs in as the family owner (আব্বু), the sender in most flows. */
  abbu: Person;
  /** The other member (আম্মু), the recipient in most flows. */
  ammu: Person;
  /** Authenticated call to the API with a person's token; returns status and parsed body. */
  call: <T = unknown>(
    who: Pick<Person, "accessToken">,
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: T }>;
  /** A user who belongs to no family (for "not for outsiders" checks). */
  outsider: () => Promise<{ accessToken: string }>;
  close: () => Promise<void>;
}

export async function apiCall<T = unknown>(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await fetch(new URL(path, API_URL), {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    /* plain text body */
  }
  return { status: res.status, body: parsed as T };
}

/**
 * The browser cannot resolve the Compose host name `minio` that presigned URLs carry. This serves those requests
 * from the published object-store port, including the CORS answers the real bucket would give.
 */
export async function routeObjectStore(context: BrowserContext): Promise<void> {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,PUT,HEAD,OPTIONS",
    "access-control-allow-headers": "*",
    "access-control-expose-headers": "*",
  };
  await context.route(/^https?:\/\/minio:9090\//, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const target = req.url().replace(/^https?:\/\/minio:9090/, MINIO_URL);
    const res = await route.fetch({ url: target });
    await route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
  });
}

const LOCK = join(tmpdir(), "ap-e2e-signup.lock");

/**
 * Specs run in parallel workers from one IP and the API limits unauthenticated calls per IP (60 a minute, and a
 * rejected call still counts), so sign-ups take turns through a lock directory and are paced.
 */
async function signUp<T>(fn: () => Promise<T>): Promise<T> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (let waited = 0; ; waited += 250) {
    try {
      await mkdir(LOCK);
      break;
    } catch {
      const age = await stat(LOCK).then(
        (s) => Date.now() - s.mtimeMs,
        () => 0,
      );
      if (age > 60_000) await rm(LOCK, { recursive: true, force: true });
      else await sleep(250);
    }
  }
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (attempt >= 5 || !/ 429 /.test(String(e))) throw e;
        const wait = Number(/"retryAfterSeconds":(\d+)/.exec(String(e))?.[1] ?? 2);
        await sleep(Math.min(wait, 30) * 1000 + 500);
      }
    }
  } finally {
    await sleep(700);
    await rm(LOCK, { recursive: true, force: true });
  }
}

const retryRateLimit = signUp;

export interface TwoUsersOptions {
  /** Extra browser-context options (permissions, geolocation…). */
  contextOptions?: Parameters<Browser["newContext"]>[0];
  /** Open Home for both people and wait until their sockets are connected. */
  connect?: boolean;
}

/** Waits until `userId` shows as online in the family's presence list (their socket is connected). */
export async function waitOnline(viewer: Pick<Person, "accessToken">, familyId: string, userId: string, online = true) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const res = await apiCall<{ items: Array<{ userId: string; online: boolean }> }>(
      viewer.accessToken,
      "GET",
      `/v1/families/${familyId}/presence`,
    );
    if (res.body.items?.some((p) => p.userId === userId && p.online === online)) return;
    if (Date.now() > deadline) throw new Error(`presence of ${userId} never became ${online ? "online" : "offline"}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** A family of two signed-up people with a browser context each, built through the API only. */
export async function twoUsers(browser: Browser, baseURL: string, opts: TwoUsersOptions = {}): Promise<TwoUsers> {
  await ensureBucket();
  const api = fetchClient(API_URL, FAKES_URL);
  const names = { abbu: "আব্বু", ammu: "আম্মু" };
  const u1 = await retryRateLimit(() => createUser(api, { phone: freshPhone() }));
  const u2 = await retryRateLimit(() => createUser(api, { phone: freshPhone() }));
  for (const [u, name] of [
    [u1, names.abbu],
    [u2, names.ammu],
  ] as const) {
    const res = await apiCall(u.accessToken, "PATCH", "/v1/me", { name });
    if (res.status >= 300) throw new Error(`setting name failed: ${res.status}`);
  }
  const family = await createFamily(api, u1, { name: "রহিম পরিবার" });
  await addMember(api, u1, u2, "member", family.id);

  const conversations = await apiCall<{ items: Array<{ id: string; kind: string }> }>(
    u1.accessToken,
    "GET",
    `/v1/families/${family.id}/conversations`,
  );
  const group = conversations.body.items.find((c) => c.kind === "group");
  if (!group) throw new Error("the family has no group conversation");

  const contexts: BrowserContext[] = [];
  const person = async (u: typeof u1, name: string): Promise<Person> => {
    const context = await browser.newContext({
      baseURL,
      locale: "bn-BD",
      timezoneId: "Asia/Dhaka",
      ...opts.contextOptions,
    });
    contexts.push(context);
    await routeObjectStore(context);
    await loginWithTokens(context, u, baseURL ?? WEB_URL);
    return {
      id: u.userId,
      phone: u.phone,
      name,
      accessToken: u.accessToken,
      refreshToken: u.refreshToken,
      context,
      page: await context.newPage(),
    };
  };
  const abbu = await person(u1, names.abbu);
  const ammu = await person(u2, names.ammu);

  const result: TwoUsers = {
    familyId: family.id,
    conversationId: group.id,
    categories: family.categories,
    accounts: family.accounts,
    abbu,
    ammu,
    call: (who, method, path, body) => apiCall(who.accessToken, method, path, body),
    outsider: async () => ({
      accessToken: (await retryRateLimit(() => createUser(api, { phone: freshPhone() }))).accessToken,
    }),
    close: async () => {
      await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    },
  };

  if (opts.connect) {
    await Promise.all([abbu.page.goto("/"), ammu.page.goto("/")]);
    await waitOnline(abbu, family.id, ammu.id);
    await waitOnline(ammu, family.id, abbu.id);
  }
  return result;
}

/**
 * One family for all tests of a `describe` block (they run in order). Each family costs two OTP requests from the
 * one test IP, and the API allows 30 an hour, so the flows share users instead of making new ones every time.
 */
export function sharedTwoUsers(opts: TwoUsersOptions = {}): () => TwoUsers {
  let shared: TwoUsers | undefined;
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async ({ browser }, testInfo) => {
    stackOnce(testInfo);
    shared = await twoUsers(browser, WEB_URL, opts);
  });
  test.afterAll(async () => {
    await shared?.close();
  });
  return () => shared!;
}
