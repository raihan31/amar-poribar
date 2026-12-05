import { describe, expect, it } from "vitest";
import { pickAudioMime, pickVideoMime, uploadMime } from "./mime";

describe("mime", () => {
  it("prefers mp4 then webm opus", () => {
    expect(pickAudioMime(() => true)).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickAudioMime((m) => m.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(pickAudioMime((m) => m === "audio/webm")).toBe("audio/webm");
    expect(pickVideoMime(() => true)).toBe("video/mp4");
    expect(pickVideoMime((m) => m.startsWith("video/webm"))).toBe("video/webm;codecs=vp8,opus");
  });

  it("null without MediaRecorder or support", () => {
    expect(pickAudioMime(null)).toBeNull();
    expect(pickAudioMime(() => false)).toBeNull();
    expect(pickVideoMime()).toBeNull(); // jsdom has no MediaRecorder
  });

  it("upload type drops codecs except opus audio", () => {
    expect(uploadMime("audio/mp4;codecs=mp4a.40.2")).toBe("audio/mp4");
    expect(uploadMime("audio/webm;codecs=opus")).toBe("audio/webm;codecs=opus");
    expect(uploadMime("audio/webm")).toBe("audio/webm;codecs=opus");
    expect(uploadMime("video/webm;codecs=vp8,opus")).toBe("video/webm");
    expect(uploadMime("video/mp4")).toBe("video/mp4");
  });
});
