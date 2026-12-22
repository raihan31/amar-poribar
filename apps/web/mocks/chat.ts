import { http, HttpResponse, type HttpHandler } from "msw";
import { demoFamily, fid } from "./fixtures";

/**
 * Mock comms routes (T-COMM-04/05/06, media T-COMM-13/14 contracts) for tests and `AP_MOCK=1` until
 * the API serves them. Media uploads go to an in-memory "bucket" behind `/v1/mock-storage/:id`.
 * State lives in memory: sends are idempotent on the client id (AC-18), reads reset unread, deletes
 * leave tombstones.
 */
interface MockMessage {
  id: string;
  conversationId: string;
  clientId: string;
  senderId: string | null;
  kind: "text" | "voice" | "video" | "system";
  body: string | null;
  media: { id: string; durationMs: number } | null;
  meta: Record<string, unknown>;
  createdAt: string;
  deletedAt: string | null;
}
interface MockConversation {
  id: string;
  kind: "group" | "direct";
  title: string | null;
  memberIds: string[];
  lastRead: Record<string, string>;
}

const demo = demoFamily();
const F = `*/v1/families/:familyId`;
const M = demo.members.map((m) => m.userId);
const nameOf = (id: string) => demo.members.find((m) => m.userId === id)?.name ?? "";
const [abbu, ammu, , dadi, tanvir] = M as [string, string, string, string, string];

interface MockMedia {
  id: string;
  conversationId: string;
  kind: "voice" | "video";
  mime: string;
  durationMs: number;
  bytes: number;
  status: "pending" | "ready";
  data: ArrayBuffer | null;
  thumbId?: string;
}

/** Limits of T-COMM-13/14 and the accepted types of FR-VNOTE-02 / T-WEB §0.5. */
const MEDIA_RULES = {
  voice: {
    maxMs: 60_000,
    maxBytes: 614_400,
    mimes: ["audio/mp4", "audio/aac", "audio/webm;codecs=opus", "audio/webm"],
  },
  video: { maxMs: 30_000, maxBytes: 8_388_608, mimes: ["video/mp4", "video/webm"] },
} as const;

let conversations: MockConversation[] = [];
let media = new Map<string, MockMedia>();
let mediaSeq = 0;
let messages: MockMessage[] = [];
let seq = 0;

/** Increasing ids so string order is time order, like UUID v7. */
function nextId(): string {
  seq += 1;
  return fid("m", seq);
}

function add(m: Omit<MockMessage, "id" | "clientId" | "media" | "meta" | "deletedAt"> & Partial<MockMessage>) {
  const id = nextId();
  messages.push({ media: null, meta: {}, deletedAt: null, clientId: id, ...m, id });
}

export function resetChatMock(now = Date.now()): void {
  seq = 0;
  mediaSeq = 0;
  media = new Map();
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  conversations = [
    { id: fid("v", 1), kind: "group", title: "সবাই", memberIds: M, lastRead: {} },
    { id: fid("v", 2), kind: "direct", title: null, memberIds: [abbu, ammu], lastRead: {} },
    { id: fid("v", 3), kind: "direct", title: null, memberIds: [abbu, dadi], lastRead: {} },
    { id: fid("v", 4), kind: "direct", title: null, memberIds: [abbu, tanvir], lastRead: {} },
  ];
  const [all, withAmmu, withDadi, withTanvir] = conversations.map((c) => c.id) as [string, string, string, string];
  messages = [];
  add({
    conversationId: withDadi,
    senderId: null,
    kind: "system",
    body: "কম্পন: খেতে আসুন",
    createdAt: at(1500),
    meta: { card: "nudge", from: dadi, to: abbu, phraseId: "come_eat", phrase: "খেতে আসুন" },
  });
  add({
    conversationId: withTanvir,
    senderId: tanvir,
    kind: "video",
    body: null,
    createdAt: at(1440),
    media: { id: fid("x", 2), durationMs: 24_000 },
  });
  add({ conversationId: all, senderId: ammu, kind: "text", body: "আজ বাজারে ইলিশ উঠেছে, নেব?", createdAt: at(12) });
  add({
    conversationId: all,
    senderId: null,
    kind: "system",
    body: null,
    createdAt: at(11),
    meta: { card: "nudge", from: abbu, to: ammu, phraseId: "come_eat", phrase: "খেতে আসুন" },
  });
  add({
    conversationId: all,
    senderId: null,
    kind: "system",
    body: null,
    createdAt: at(10),
    meta: {
      card: "expense",
      by: ammu,
      category: "বাজার",
      amountPaisa: 85_000,
      transactionId: demo.transactions[1]!.id,
    },
  });
  add({ conversationId: all, senderId: abbu, kind: "text", body: "হ্যাঁ, দুই কেজি নিন।", createdAt: at(9) });
  add({
    conversationId: withAmmu,
    senderId: ammu,
    kind: "voice",
    body: null,
    createdAt: at(5),
    media: { id: fid("x", 1), durationMs: 12_000 },
  });
  for (const m of messages)
    if (m.media)
      media.set(m.media.id, {
        id: m.media.id,
        conversationId: m.conversationId,
        kind: m.kind === "video" ? "video" : "voice",
        mime: m.kind === "video" ? "video/mp4" : "audio/mp4",
        durationMs: m.media.durationMs,
        bytes: 0,
        status: "ready",
        data: null,
      });
  // Everyone else has read the group up to the last message, so the sender sees "পড়েছে".
  for (const id of [ammu, dadi, tanvir]) conversations[0]!.lastRead[id] = messages[messages.length - 2]!.id;
}
resetChatMock();

function preview(m: MockMessage): string {
  if (m.deletedAt) return "মুছে ফেলা হয়েছে";
  if (m.kind === "voice") return "ভয়েস মেসেজ";
  if (m.kind === "video") return "ভিডিও মেসেজ";
  return (m.body ?? "").slice(0, 80);
}

function toJson(m: MockMessage, me: string) {
  const c = conversations.find((x) => x.id === m.conversationId)!;
  const receipts =
    m.senderId === me
      ? c.memberIds
          .filter((u) => u !== me && (c.lastRead[u] ?? "") >= m.id)
          .map((userId) => ({ userId, readAt: m.createdAt }))
      : undefined;
  return { ...m, receipts };
}

const ME = abbu;

const problem = (status: number, code: string) => HttpResponse.json({ error: { code, message: code } }, { status });

/** One second of silence as WAV, served for seeded notes that have no uploaded bytes. */
function silence(): ArrayBuffer {
  const rate = 8000;
  const buf = new ArrayBuffer(44 + rate);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + rate, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, "data");
  v.setUint32(40, rate, true);
  new Uint8Array(buf, 44).fill(128);
  return buf;
}

/** Presigned PUT stand-in: goes through the BFF proxy, so it needs the CSRF header like any write. */
function mockUpload(id: string, mime: string) {
  return {
    url: `/api/proxy/v1/mock-storage/${id}`,
    method: "PUT",
    headers: { "Content-Type": mime, "x-ap-csrf": "1" },
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
}

function presign(kind: "voice" | "video") {
  return async ({
    params,
    request,
  }: {
    params: Record<string, string | readonly string[] | undefined>;
    request: Request;
  }) => {
    const b = (await request.json()) as { durationMs: number; bytes: number; mime: string; thumbBytes?: number };
    const rule = MEDIA_RULES[kind];
    if (!conversations.some((c) => c.id === params.cid)) return problem(404, "not_found");
    if (b.durationMs > rule.maxMs || b.bytes > rule.maxBytes) return problem(413, "media_too_large");
    if (!(rule.mimes as readonly string[]).includes(b.mime)) return problem(415, "media_type");
    mediaSeq += 1;
    const id = fid("y", mediaSeq);
    const row: MockMedia = {
      id,
      conversationId: String(params.cid),
      kind,
      mime: b.mime,
      durationMs: b.durationMs,
      bytes: b.bytes,
      status: "pending",
      data: null,
    };
    media.set(id, row);
    if (kind === "voice") return HttpResponse.json({ mediaId: id, upload: mockUpload(id, b.mime) });
    const thumbId = `${id}-t`;
    row.thumbId = thumbId;
    media.set(thumbId, { ...row, id: thumbId, mime: "image/jpeg", bytes: b.thumbBytes ?? 0 });
    return HttpResponse.json({
      mediaId: id,
      uploads: { video: mockUpload(id, b.mime), video_thumb: mockUpload(thumbId, "image/jpeg") },
    });
  };
}

function confirm(kind: "voice" | "video") {
  return async ({
    params,
    request,
  }: {
    params: Record<string, string | readonly string[] | undefined>;
    request: Request;
  }) => {
    const { clientId } = (await request.json()) as { clientId: string };
    const m = media.get(String(params.id));
    if (!m || m.kind !== kind) return problem(404, "not_found");
    const existing = messages.find((x) => x.conversationId === m.conversationId && x.clientId === clientId);
    if (existing) return HttpResponse.json(toJson(existing, ME));
    if (!m.data) return problem(409, "upload_mismatch");
    m.status = "ready";
    if (m.thumbId) media.get(m.thumbId)!.status = "ready";
    add({
      conversationId: m.conversationId,
      clientId,
      senderId: ME,
      kind,
      body: null,
      createdAt: new Date().toISOString(),
      media: { id: m.id, durationMs: m.durationMs },
      meta: m.thumbId ? { durationMs: m.durationMs, thumbMediaId: m.thumbId } : { durationMs: m.durationMs },
    });
    return HttpResponse.json(toJson(messages[messages.length - 1]!, ME), { status: 201 });
  };
}

export const chatHandlers: HttpHandler[] = [
  http.get(`${F}/conversations`, () => {
    const items = conversations.map((c) => {
      const own = messages.filter((m) => m.conversationId === c.id);
      const last = own[own.length - 1];
      const unread = own.filter((m) => m.senderId !== ME && !m.deletedAt && m.id > (c.lastRead[ME] ?? "")).length;
      return {
        id: c.id,
        kind: c.kind,
        title: c.title,
        unread,
        last: last
          ? {
              id: last.id,
              kind: last.kind,
              preview: preview(last),
              senderId: last.senderId,
              createdAt: last.createdAt,
              meta: last.meta,
              media: last.media,
              deletedAt: last.deletedAt,
            }
          : null,
        members: c.memberIds.map((userId) => ({ userId, displayName: nameOf(userId) })),
      };
    });
    items.sort((a, b) => (b.last?.createdAt ?? "").localeCompare(a.last?.createdAt ?? ""));
    return HttpResponse.json({ totalUnread: items.reduce((s, c) => s + c.unread, 0), items });
  }),
  http.post(`${F}/conversations`, async ({ request }) => {
    const { withUserId } = (await request.json()) as { withUserId: string };
    if (!M.includes(withUserId) || withUserId === ME)
      return HttpResponse.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
    let c = conversations.find((x) => x.kind === "direct" && x.memberIds.includes(withUserId));
    if (!c) {
      c = {
        id: fid("v", conversations.length + 1),
        kind: "direct",
        title: null,
        memberIds: [ME, withUserId],
        lastRead: {},
      };
      conversations.push(c);
    }
    return HttpResponse.json({ id: c.id });
  }),
  http.get("*/v1/conversations/:cid/messages", ({ params, request }) => {
    const url = new URL(request.url);
    const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 50));
    const cursor = url.searchParams.get("cursor");
    const all = messages
      .filter((m) => m.conversationId === params.cid && (!cursor || m.id < cursor))
      .sort((a, b) => b.id.localeCompare(a.id));
    const items = all.slice(0, limit).map((m) => toJson(m, ME));
    return HttpResponse.json({ items, nextCursor: all.length > limit ? items[items.length - 1]!.id : null });
  }),
  http.post("*/v1/conversations/:cid/messages", async ({ params, request }) => {
    const { id: clientId, body } = (await request.json()) as { id: string; body: string };
    const text = (body ?? "").trim();
    if (!text || text.length > 2000)
      return HttpResponse.json({ error: { code: "invalid_request", message: "Invalid" } }, { status: 400 });
    const existing = messages.find((m) => m.conversationId === params.cid && m.clientId === clientId);
    if (existing) return HttpResponse.json(toJson(existing, ME), { status: 200 });
    add({
      conversationId: String(params.cid),
      clientId,
      senderId: ME,
      kind: "text",
      body: text,
      createdAt: new Date().toISOString(),
    });
    return HttpResponse.json(toJson(messages[messages.length - 1]!, ME), { status: 201 });
  }),
  http.post("*/v1/conversations/:cid/read", async ({ params, request }) => {
    const { upTo } = (await request.json()) as { upTo: string };
    const c = conversations.find((x) => x.id === params.cid);
    if (!c) return HttpResponse.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
    if ((c.lastRead[ME] ?? "") < upTo) c.lastRead[ME] = upTo;
    return HttpResponse.json({ lastReadMessageId: c.lastRead[ME] });
  }),
  http.post("*/v1/conversations/:cid/voice-notes", presign("voice")),
  http.post("*/v1/conversations/:cid/video-messages", presign("video")),
  http.post("*/v1/voice-notes/:id/confirm", confirm("voice")),
  http.post("*/v1/video-messages/:id/confirm", confirm("video")),
  http.put("*/v1/mock-storage/:id", async ({ params, request }) => {
    const m = media.get(String(params.id));
    if (!m) return problem(404, "not_found");
    m.data = await request.arrayBuffer();
    return new HttpResponse(null, { status: 200 });
  }),
  http.get("*/v1/mock-storage/:id", ({ params }) => {
    const m = media.get(String(params.id));
    if (!m || m.status !== "ready") return problem(404, "not_found");
    const body = m.data && m.data.byteLength > 0 ? m.data : silence();
    return new HttpResponse(body, { headers: { "content-type": m.data ? m.mime.split(";")[0]! : "audio/wav" } });
  }),
  http.get("*/v1/media/:id", ({ params }) => {
    const m = media.get(String(params.id));
    if (!m || m.status !== "ready") return problem(404, "not_found");
    return HttpResponse.json(
      {
        url: `/api/proxy/v1/mock-storage/${m.id}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        contentType: m.mime,
        bytes: m.bytes,
        durationMs: m.durationMs,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }),
  http.delete("*/v1/messages/:id", ({ params }) => {
    const m = messages.find((x) => x.id === params.id);
    if (!m) return HttpResponse.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
    if (m.senderId !== ME)
      return HttpResponse.json({ error: { code: "forbidden", message: "Forbidden" } }, { status: 403 });
    m.body = null;
    m.media = null;
    m.deletedAt = new Date().toISOString();
    return new HttpResponse(null, { status: 204 });
  }),
];
