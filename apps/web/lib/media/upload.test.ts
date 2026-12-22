import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import {
  MediaTooLargeError,
  flushMediaOutbox,
  mediaOutbox,
  resetMediaOutbox,
  sendMediaNote,
  uploadMediaNote,
  type PutFn,
} from "./upload";

const blob = (bytes: number, type = "audio/webm") => new Blob([new Uint8Array(bytes)], { type });
const note = (over: Partial<Parameters<typeof uploadMediaNote>[0]> = {}) => ({
  id: "0190-client",
  conversationId: "c1",
  kind: "voice" as const,
  blob: blob(4096),
  mime: "audio/webm;codecs=opus",
  durationMs: 12_000,
  ...over,
});

function routes(log: string[], bodies: unknown[] = []) {
  server.use(
    http.post("*/api/proxy/v1/conversations/c1/voice-notes", async ({ request }) => {
      bodies.push(await request.json());
      log.push("presign");
      return HttpResponse.json({
        mediaId: "md1",
        upload: { url: "https://storage.test/voice/md1", method: "PUT", headers: { "Content-Type": "audio/webm" } },
      });
    }),
    http.post("*/api/proxy/v1/voice-notes/md1/confirm", async ({ request }) => {
      bodies.push(await request.json());
      log.push(`confirm:${request.headers.get("idempotency-key")}`);
      return HttpResponse.json({ id: "m9", clientId: "0190-client", conversationId: "c1", kind: "voice" });
    }),
  );
}

describe("upload", () => {
  beforeEach(() => resetMediaOutbox());

  it("rejects over 600 KB before requesting upload", async () => {
    const log: string[] = [];
    routes(log);
    const put = vi.fn<PutFn>();
    await expect(uploadMediaNote(note({ blob: blob(700 * 1024) }), { put })).rejects.toBeInstanceOf(MediaTooLargeError);
    await expect(uploadMediaNote(note({ durationMs: 61_000 }), { put })).rejects.toBeInstanceOf(MediaTooLargeError);
    await expect(
      sendMediaNote({ ...note({ blob: blob(700 * 1024) }), familyId: "f1", senderId: "u1" }, { put }),
    ).rejects.toBeInstanceOf(MediaTooLargeError);
    expect(log).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    expect(mediaOutbox()).toEqual([]); // nothing queued either
  });

  it("uploads then confirms in order", async () => {
    const log: string[] = [];
    const bodies: unknown[] = [];
    routes(log, bodies);
    const put: PutFn = async (target, body) => {
      log.push(`put:${target.url}:${body.size}:${target.headers?.["Content-Type"]}`);
    };
    const row = await uploadMediaNote(note(), { put });
    expect(log).toEqual(["presign", "put:https://storage.test/voice/md1:4096:audio/webm", "confirm:0190-client"]);
    expect(bodies[0]).toEqual({
      durationMs: 12_000,
      bytes: 4096,
      mime: "audio/webm;codecs=opus",
      clientId: "0190-client",
    });
    expect(bodies[1]).toEqual({ clientId: "0190-client" });
    expect(row).toMatchObject({ id: "m9", kind: "voice" });
  });

  it("retries put 3 times", async () => {
    const log: string[] = [];
    routes(log);
    let calls = 0;
    const put: PutFn = async () => {
      calls += 1;
      if (calls <= 3) throw new Error("network");
    };
    await uploadMediaNote(note(), { put, retryDelayMs: 0 });
    expect(calls).toBe(4); // first try + 3 retries
    expect(log).toEqual(["presign", "confirm:0190-client"]);

    log.length = 0;
    calls = 0;
    const always: PutFn = async () => {
      calls += 1;
      throw new Error("network");
    };
    await expect(uploadMediaNote(note(), { put: always, retryDelayMs: 0 })).rejects.toThrow("network");
    expect(calls).toBe(4);
    expect(log).toEqual(["presign"]); // never confirmed
  });

  it("offline note waits in the outbox and goes out on flush", async () => {
    const log: string[] = [];
    server.use(http.post("*/api/proxy/v1/conversations/c1/voice-notes", () => HttpResponse.error()));
    const put = vi.fn<PutFn>(async () => {});
    const res = await sendMediaNote({ ...note(), familyId: "f1", senderId: "u1" }, { put, retryDelayMs: 0 });
    expect(res).toEqual({ status: "queued" });
    expect(mediaOutbox("c1")).toHaveLength(1);

    server.resetHandlers();
    routes(log);
    const onSent = vi.fn();
    expect(await flushMediaOutbox({ put, retryDelayMs: 0, onSent })).toBe(1);
    expect(onSent).toHaveBeenCalledWith(
      expect.objectContaining({ id: "0190-client" }),
      expect.objectContaining({ id: "m9" }),
    );
    expect(mediaOutbox()).toEqual([]);
  });

  it("unsupported type from the server is not queued", async () => {
    server.use(
      http.post("*/api/proxy/v1/conversations/c1/voice-notes", () =>
        HttpResponse.json({ error: { code: "media_type", message: "Unsupported" } }, { status: 415 }),
      ),
    );
    await expect(sendMediaNote({ ...note(), familyId: "f1", senderId: "u1" }, { put: vi.fn() })).rejects.toMatchObject({
      code: "media_type",
    });
    expect(mediaOutbox()).toEqual([]);
  });

  it("video sends the thumbnail size and uploads both", async () => {
    const puts: string[] = [];
    let presignBody: unknown;
    server.use(
      http.post("*/api/proxy/v1/conversations/c1/video-messages", async ({ request }) => {
        presignBody = await request.json();
        return HttpResponse.json({
          mediaId: "vd1",
          uploads: { video: { url: "https://s/v" }, video_thumb: { url: "https://s/t" } },
        });
      }),
      http.post("*/api/proxy/v1/video-messages/vd1/confirm", () => HttpResponse.json({ id: "m10", kind: "video" })),
    );
    await uploadMediaNote(
      note({
        kind: "video",
        blob: blob(100_000, "video/webm"),
        mime: "video/webm",
        durationMs: 20_000,
        thumb: blob(900),
      }),
      { put: async (t) => void puts.push(t.url) },
    );
    expect(presignBody).toMatchObject({ bytes: 100_000, thumbBytes: 900, mime: "video/webm" });
    expect(puts).toEqual(["https://s/v", "https://s/t"]);
  });
});
