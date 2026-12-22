import type { RecorderEnv } from "./recorder";

/**
 * Test doubles for `getUserMedia` and `MediaRecorder` (jsdom has neither). Used by the media unit
 * tests and the voice-note screen tests; never imported by app code.
 */
export class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  state = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    public stream: MediaStream,
    public options: MediaRecorderOptions = {},
  ) {
    this.mimeType = options.mimeType ?? "audio/webm";
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(FakeMediaRecorder.bytes)], { type: this.mimeType }) });
    this.onstop?.();
  }
  /** Size of the blob each fake recording produces. */
  static bytes = 2048;
  static reset() {
    FakeMediaRecorder.instances = [];
    FakeMediaRecorder.bytes = 2048;
  }
}

export interface FakeTrack {
  stopped: boolean;
  stop(): void;
}

export function fakeStream(): MediaStream & { tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = [
    {
      stopped: false,
      stop() {
        this.stopped = true;
      },
    },
  ];
  return { tracks, getTracks: () => tracks } as unknown as MediaStream & { tracks: FakeTrack[] };
}

/** A recorder environment that grants the microphone (or denies it with `deny`). */
export function fakeRecorderEnv(opts: { deny?: boolean; supports?: (m: string) => boolean } = {}): RecorderEnv & {
  streams: Array<ReturnType<typeof fakeStream>>;
} {
  const streams: Array<ReturnType<typeof fakeStream>> = [];
  return {
    streams,
    getUserMedia: async () => {
      if (opts.deny) throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
      const s = fakeStream();
      streams.push(s);
      return s;
    },
    MediaRecorder: FakeMediaRecorder as unknown as RecorderEnv["MediaRecorder"],
    AudioContext: null,
    supports: opts.supports ?? ((m) => m.startsWith("audio/webm") || m.startsWith("video/webm")),
  };
}
