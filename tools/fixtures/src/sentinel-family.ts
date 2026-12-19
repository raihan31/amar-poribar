/**
 * A family whose every private field holds a sentinel string (T-ADM-13, AC-31). Staff routes must never
 * return any of them. Builders talk HTTP; the few fields no route can set (FCM tokens, storage keys) go
 * through the SQL tag the caller passes in.
 */

export type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Record<string, unknown>[]>;

export interface SentinelDeps {
  call(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    opts?: { token?: string; body?: unknown },
  ): Promise<{ status: number; body: unknown }>;
  /** Signs a phone number in (local format) and returns its access token. */
  login(phone: string): Promise<string>;
  sql: SqlTag;
  /** Delivers pending outbox events (the family's group conversation is created by one). */
  drain(): Promise<unknown>;
  /** Current consent policy version (the identity module's `POLICY_VERSION`). */
  policyVersion: string;
  /** Puts bytes into object storage (the voice note upload). */
  putObject(key: string, bytes: Uint8Array, mime: string): Promise<void>;
}

export const SENTINEL_PHONES = ["+8801700000001", "+8801700000002", "+8801700000003"] as const;
type SentinelPrefix = `SENTINEL_${string}_`;
const LOCAL = (e164: string) => `0${e164.slice(4)}`;
const sentinel = (prefix: SentinelPrefix, n = 1) => `${prefix}${n}_7f3a`;

export interface SentinelFamily {
  familyId: string;
  ownerUserId: string;
  memberUserId: string;
  ownerToken: string;
  conversationId: string;
  /** Free text strings that must never appear in a staff response. */
  sentinels: string[];
  /** Full phone numbers (E.164 and local) that must never appear unmasked. */
  phones: string[];
  /** Private ids (transaction, message, voice media) that no staff route has a reason to return. */
  privateIds: string[];
  /** Ids of two privacy requests (export, erasure) of the family members. */
  exportRequestId: string;
  erasureRequestId: string;
}

function must<T>(r: { status: number; body: unknown }, what: string): T {
  if (r.status < 200 || r.status >= 300)
    throw new Error(`sentinel fixture: ${what} failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as T;
}

export async function seedSentinelFamily(d: SentinelDeps): Promise<SentinelFamily> {
  const [ownerPhone, memberPhone, erasePhone] = SENTINEL_PHONES;
  const ownerToken = await d.login(LOCAL(ownerPhone));
  const memberToken = await d.login(LOCAL(memberPhone));
  const eraseToken = await d.login(LOCAL(erasePhone));
  const names = [sentinel("SENTINEL_NAME_", 1), sentinel("SENTINEL_NAME_", 2), sentinel("SENTINEL_NAME_", 3)];
  for (const [token, name] of [
    [ownerToken, names[0]!],
    [memberToken, names[1]!],
    [eraseToken, names[2]!],
  ] as const) {
    must(await d.call("PATCH", "/v1/me", { token, body: { name } }), "set name");
  }
  const ownerUserId = must<{ user: { id: string } }>(await d.call("GET", "/v1/me", { token: ownerToken }), "me").user
    .id;
  const memberUserId = must<{ user: { id: string } }>(await d.call("GET", "/v1/me", { token: memberToken }), "me").user
    .id;
  const eraseUserId = must<{ user: { id: string } }>(await d.call("GET", "/v1/me", { token: eraseToken }), "me").user
    .id;

  const family = must<{ id: string }>(
    await d.call("POST", "/v1/families", { token: ownerToken, body: { name: "Sentinel Family" } }),
    "family",
  );
  const familyId = family.id;
  const invite = must<{ token: string }>(
    await d.call("POST", `/v1/families/${familyId}/invites`, { token: ownerToken, body: { role: "member" } }),
    "invite",
  );
  must(await d.call("POST", `/v1/invites/${invite.token}/accept`, { token: memberToken }), "accept");

  const base = `/v1/families/${familyId}`;
  const categories = must<{ id: string; kind: string }[]>(
    await d.call("GET", `${base}/categories`, { token: ownerToken }),
    "categories",
  );
  const accounts = must<{ id: string }[]>(await d.call("GET", `${base}/accounts`, { token: ownerToken }), "accounts");
  const category = categories.find((c) => c.kind === "expense") ?? categories[0]!;
  const txn = must<{ id: string }>(
    await d.call("POST", `${base}/transactions`, {
      token: ownerToken,
      body: {
        type: "expense",
        amountPaisa: 123_456,
        occurredAt: "2026-01-10T06:00:00.000Z",
        categoryId: category.id,
        accountId: accounts[0]!.id,
        note: sentinel("SENTINEL_NOTE_"),
        counterparty: sentinel("SENTINEL_CPTY_"),
        trxId: sentinel("SENTINEL_TRX_"),
      },
    }),
    "transaction",
  );

  await d.drain();
  const [group] = await d.sql`select id from comms.conversations where family_id = ${familyId} and kind = 'group'`;
  const conversationId = String(group?.id);
  const messageBody = `${sentinel("SENTINEL_MSG_")} ${SENTINEL_PHONES[0]}`;
  const message = must<{ id: string }>(
    await d.call("POST", `/v1/conversations/${conversationId}/messages`, {
      token: ownerToken,
      body: { id: "e8b9838e-262b-49da-84a7-2bee85adb859", body: messageBody },
    }),
    "message",
  );
  must(
    await d.call("POST", "/v1/me/consents", {
      token: ownerToken,
      body: { kind: "voice_notes", version: d.policyVersion, locale: "bn" },
    }),
    "voice consent",
  );
  const clientId = "0b9a3c1e-5d1c-4c1b-9e57-3f0b6a1d2c11";
  const voice = must<{ mediaId: string }>(
    await d.call("POST", `/v1/conversations/${conversationId}/voice-notes`, {
      token: ownerToken,
      body: { clientId, durationMs: 500, bytes: 200, mime: "audio/mp4" },
    }),
    "voice upload",
  );
  const storageKey = sentinel("SENTINEL_KEY_");
  await d.sql`update comms.media set storage_key = ${storageKey} where id = ${voice.mediaId}`;
  await d.putObject(storageKey, new Uint8Array(200), "audio/mp4");
  must(
    await d.call("POST", `/v1/voice-notes/${voice.mediaId}/confirm`, { token: ownerToken, body: { clientId } }),
    "voice confirm",
  );

  // Push tokens cannot be set through a route of this milestone's fixtures: write them directly.
  const fcm = [sentinel("SENTINEL_FCM_", 1), sentinel("SENTINEL_FCM_", 2)];
  await d.sql`insert into identity.devices (user_id, device_id, platform, fcm_token) values (${ownerUserId}, 'dev-1', 'android', ${fcm[0]!})`;
  await d.sql`insert into identity.devices (user_id, device_id, platform, fcm_token) values (${memberUserId}, 'dev-2', 'ios', ${fcm[1]!})`;

  // Dhar (lending) and shopping have no tables yet in this milestone: their sentinels are planted only
  // when the tables exist, so the fixture keeps working when those modules land.
  const dhar = sentinel("SENTINEL_DHAR_");
  const shop = sentinel("SENTINEL_SHOP_");

  // Privacy requests: an export (via the API) and an erasure (inserted: the erasure route needs a grace UI flow).
  const exp = must<{ requestId: string }>(await d.call("POST", "/v1/me/export", { token: memberToken }), "export");
  const [erasure] = await d.sql`
    insert into privacy.requests (user_id, kind, status, step, requested_at, due_at, grace_until, meta)
    values (${eraseUserId}, 'erasure', 'open', 'grace', '2026-01-14T06:00:00Z'::timestamptz,
            '2026-02-13T06:00:00Z'::timestamptz, '2026-02-13T06:00:00Z'::timestamptz, '{}'::jsonb) returning id`;

  return {
    familyId,
    ownerUserId,
    memberUserId,
    ownerToken,
    conversationId,
    sentinels: [
      ...names,
      messageBody.split(" ")[0]!,
      sentinel("SENTINEL_NOTE_"),
      sentinel("SENTINEL_CPTY_"),
      sentinel("SENTINEL_TRX_"),
      storageKey,
      ...fcm,
      dhar,
      shop,
    ],
    phones: SENTINEL_PHONES.flatMap((p) => [p, p.slice(1), LOCAL(p)]),
    privateIds: [txn.id, message.id, voice.mediaId],
    exportRequestId: exp.requestId,
    erasureRequestId: String(erasure?.id),
  };
}
