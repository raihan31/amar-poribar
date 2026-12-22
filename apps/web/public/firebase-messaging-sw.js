// Amar Poribar web push worker (FR-NOT-01, FR-NUDGE-08 web). Registered by lib/push/register.ts with its own
// scope so it never replaces the app-shell worker (/sw.js).
//
// The server sends FCM *data* messages only (no `notification` block), so the push payload is
// `{ data: { kind, v, inboxId, ... } }`. The Firebase SDK is not loaded here: FCM web push arrives as a plain
// `push` event, and handling it directly keeps the worker free of third-party scripts.
// Copy is Bangla: the worker has no locale, and the server may send its own `title` / `body`.

// Same as lib/comms/vibration.ts VIBRATION_PATTERNS (a test keeps them equal).
const VIBRATION = { soft: [200], medium: [300, 150, 300], strong: [500, 200, 500, 200, 500] };
const RING = [500, 300, 500, 300, 500, 300, 500, 300];
const PREVIEW_MAX = 80;
const PUSH_MESSAGE_TYPE = "ap-push";
const ICON = "/icons/192.png";

function str(v) {
  return typeof v === "string" ? v : "";
}

function truncate(text, max) {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join("") + "…";
}

/** Server `kind` (InboxKind) or the task's `type`, mapped to nudge | call | msg | inbox. */
function pushType(data) {
  const t = str(data.type) || str(data.kind);
  if (t === "nudge") return "nudge";
  if (t === "call" || t === "call_incoming") return "call";
  if (t === "msg" || t === "message") return "msg";
  return "inbox";
}

/** Builds `[title, options]` for `showNotification`, or null when there is nothing to show. */
function toNotification(data) {
  const type = pushType(data);
  if (type === "nudge") {
    const id = str(data.nudgeId);
    const sender = str(data.senderName) || "পরিবারের একজন";
    const quiet = data.quiet === "1";
    const options = {
      body: str(data.body) || `${sender} আপনাকে কম্পন দিয়েছেন`,
      icon: ICON,
      requireInteraction: true,
      tag: id || "nudge",
      renotify: true,
      data: { url: id ? `/buzz?nudge=${encodeURIComponent(id)}` : "/buzz", nudgeId: id },
      actions: id ? [{ action: "coming", title: "আসছি" }] : [],
    };
    if (quiet) options.silent = true;
    else options.vibrate = VIBRATION[str(data.intensity)] || VIBRATION.medium;
    return [str(data.title) || str(data.phrase) || "কম্পন", options];
  }
  if (type === "call") {
    const id = str(data.callId);
    const caller = str(data.callerName) || "পরিবারের একজন";
    return [
      str(data.title) || `${caller} ভিডিও কল করছেন`,
      {
        body: str(data.body) || "ধরতে চাপুন",
        icon: ICON,
        requireInteraction: true,
        tag: `call-${id}`,
        renotify: true,
        vibrate: RING,
        data: { url: id ? `/call/${encodeURIComponent(id)}` : "/chat", callId: id },
        actions: [
          { action: "answer", title: "ধরুন" },
          { action: "decline", title: "রাখুন" },
        ],
      },
    ];
  }
  if (type === "msg") {
    const cid = str(data.conversationId);
    return [
      str(data.title) || str(data.senderName) || "নতুন কথা",
      {
        body: truncate(str(data.body) || str(data.preview) || "নতুন কথা এসেছে", PREVIEW_MAX),
        icon: ICON,
        tag: cid ? `msg-${cid}` : "msg",
        data: { url: cid ? `/chat/${encodeURIComponent(cid)}` : "/chat" },
      },
    ];
  }
  return [
    str(data.title) || "আমার পরিবার",
    {
      body: truncate(str(data.body) || "নতুন খবর আছে", PREVIEW_MAX),
      icon: ICON,
      tag: str(data.inboxId) || undefined,
      data: { url: str(data.url) || "/notifications" },
    },
  ];
}

function windows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true });
}

/** FCM data message handler (what `onBackgroundMessage` would do with the Firebase SDK). */
async function onBackgroundMessage(data) {
  // A focused tab gets the data instead of a notification (it has the live socket and its own UI).
  const focused = (await windows()).filter((c) => c.focused);
  if (focused.length > 0) {
    for (const c of focused) c.postMessage({ type: PUSH_MESSAGE_TYPE, data });
    return;
  }
  const n = toNotification(data);
  if (n) await self.registration.showNotification(n[0], n[1]);
}

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    payload = null;
  }
  const data = payload && typeof payload === "object" ? payload.data : null;
  if (!data || typeof data !== "object") return;
  event.waitUntil(onBackgroundMessage(data));
});

async function openUrl(url) {
  const all = await windows();
  const same = all.find((c) => new URL(c.url, self.location.origin).origin === self.location.origin);
  if (same) {
    await same.focus();
    if (typeof same.navigate === "function") await same.navigate(url).catch(() => null);
    return;
  }
  await self.clients.openWindow(url);
}

function callApi(path, body) {
  // Same-origin BFF proxy: the session cookie authenticates, `x-ap-csrf` passes the CSRF check.
  return self
    .fetch(`/api/proxy${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", "x-ap-csrf": "1" },
      body: JSON.stringify(body),
    })
    .catch(() => null);
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = (n && n.data) || {};
  n.close();
  if (event.action === "coming" && data.nudgeId) {
    event.waitUntil(callApi(`/v1/nudges/${encodeURIComponent(data.nudgeId)}/reply`, { reply: "coming" }));
    return;
  }
  // Declining needs the socket (`call.reject`); with no open tab the call simply times out as missed.
  if (event.action === "decline") return;
  if (event.action === "answer" && data.callId) {
    event.waitUntil(openUrl(`/call/${encodeURIComponent(data.callId)}?answer=1`));
    return;
  }
  event.waitUntil(openUrl(str(data.url) || "/"));
});
