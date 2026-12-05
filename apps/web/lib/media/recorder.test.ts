import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMediaRecorder, fakeRecorderEnv } from "./fake-media";
import { NoteRecorder, RecorderError, canRecord } from "./recorder";

describe("NoteRecorder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeMediaRecorder.reset();
  });
  afterEach(() => vi.useRealTimers());

  it("stops at 60 seconds", async () => {
    const env = fakeRecorderEnv();
    const onAutoStop = vi.fn();
    const r = new NoteRecorder("voice", { env, onAutoStop });
    await r.start();
    expect(r.state).toBe("recording");
    const rec = FakeMediaRecorder.instances[0]!;
    expect(rec.options).toMatchObject({ mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 32_000 });

    await vi.advanceTimersByTimeAsync(59_000);
    expect(r.state).toBe("recording");
    expect(r.elapsedMs()).toBe(59_000);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(r.state).toBe("stopped");
    expect(onAutoStop).toHaveBeenCalledTimes(1);
    const media = onAutoStop.mock.calls[0]![0];
    expect(media).toMatchObject({ kind: "voice", durationMs: 60_000, bytes: 2048, mime: "audio/webm;codecs=opus" });
    expect(env.streams[0]!.tracks[0]!.stopped).toBe(true); // microphone released
  });

  it("video stops at 30 seconds at 600 kbps", async () => {
    const onAutoStop = vi.fn();
    const r = new NoteRecorder("video", { env: fakeRecorderEnv(), onAutoStop });
    await r.start();
    expect(FakeMediaRecorder.instances[0]!.options).toMatchObject({
      mimeType: "video/webm;codecs=vp8,opus",
      videoBitsPerSecond: 600_000,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onAutoStop.mock.calls[0]![0]).toMatchObject({ kind: "video", durationMs: 30_000 });
  });

  it("manual stop returns the recording and ticks the timer", async () => {
    const onTick = vi.fn();
    const r = new NoteRecorder("voice", { env: fakeRecorderEnv(), onTick });
    await r.start();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(onTick).toHaveBeenLastCalledWith(12_000);
    const media = await r.stop();
    expect(media.durationMs).toBe(12_000);
    expect(await r.stop()).toBe(media); // second call returns the same recording
    expect(r.levels()).toHaveLength(15);
  });

  it("denied microphone is a RecorderError", async () => {
    const r = new NoteRecorder("voice", { env: fakeRecorderEnv({ deny: true }) });
    await expect(r.start()).rejects.toEqual(new RecorderError("denied"));
    expect(r.state).toBe("idle");
  });

  it("no MediaRecorder means unsupported", async () => {
    const env = { ...fakeRecorderEnv(), MediaRecorder: null };
    expect(canRecord(env)).toBe(false);
    await expect(new NoteRecorder("voice", { env }).start()).rejects.toMatchObject({ reason: "unsupported" });
  });

  it("cancel frees the microphone and keeps nothing", async () => {
    const env = fakeRecorderEnv();
    const r = new NoteRecorder("voice", { env });
    await r.start();
    r.cancel();
    expect(r.state).toBe("idle");
    expect(env.streams[0]!.tracks[0]!.stopped).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000); // the cap no longer fires
    expect(r.state).toBe("idle");
  });
});
