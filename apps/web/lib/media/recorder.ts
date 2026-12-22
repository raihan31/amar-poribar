import { pickAudioMime, pickVideoMime, type Supports } from "./mime";

/**
 * `MediaRecorder` wrapper for voice notes and video messages (T-WEB-34 step 2, FR-VNOTE-01/02,
 * FR-VMSG-01): mono audio at 32 kbps, video 640×360 at 600 kbps; stops by itself at 60 s (voice) or
 * 30 s (video). Exposes the elapsed time and microphone levels for the waveform.
 */
export type MediaKind = "voice" | "video";

export const MAX_MS: Record<MediaKind, number> = { voice: 60_000, video: 30_000 };
export const AUDIO_BITS = 32_000;
export const VIDEO_BITS = 600_000;
export const WAVE_BARS = 15;
const TICK_MS = 200;

export interface RecordedMedia {
  kind: MediaKind;
  blob: Blob;
  /** Type the browser recorded, e.g. `audio/webm;codecs=opus`. */
  mime: string;
  durationMs: number;
  bytes: number;
}

export type RecorderFailure = "denied" | "unsupported" | "no_device" | "failed";

export class RecorderError extends Error {
  constructor(public reason: RecorderFailure) {
    super(`recorder: ${reason}`);
    this.name = "RecorderError";
  }
}

interface RecorderLike {
  state: string;
  mimeType?: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}
type RecorderCtor = new (stream: MediaStream, options?: MediaRecorderOptions) => RecorderLike;

interface AnalyserLike {
  fftSize: number;
  frequencyBinCount: number;
  getByteFrequencyData(a: Uint8Array): void;
}
interface AudioContextLike {
  createMediaStreamSource(s: MediaStream): { connect(n: unknown): void };
  createAnalyser(): AnalyserLike;
  close(): Promise<void>;
}
type AudioContextCtor = new () => AudioContextLike;

/** Browser seams, replaced in tests. */
export interface RecorderEnv {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorder?: RecorderCtor | null;
  AudioContext?: AudioContextCtor | null;
  supports?: Supports | null;
}

function browserEnv(): Required<RecorderEnv> {
  const g = globalThis as unknown as {
    navigator?: Navigator;
    MediaRecorder?: RecorderCtor & { isTypeSupported?: Supports };
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  const md = g.navigator?.mediaDevices;
  const MR = g.MediaRecorder ?? null;
  return {
    getUserMedia: md?.getUserMedia ? (c) => md.getUserMedia(c) : (undefined as never),
    MediaRecorder: MR,
    AudioContext: g.AudioContext ?? g.webkitAudioContext ?? null,
    supports: MR?.isTypeSupported ? (m) => MR.isTypeSupported!(m) : null,
  };
}

/** Is recording possible at all in this browser? */
export function canRecord(env: RecorderEnv = {}): boolean {
  const e = { ...browserEnv(), ...env };
  return !!e.getUserMedia && !!e.MediaRecorder;
}

export interface RecorderOptions {
  env?: RecorderEnv;
  /** Elapsed milliseconds, about five times a second while recording. */
  onTick?: (ms: number) => void;
  /** The cap was reached and the recording stopped by itself. */
  onAutoStop?: (media: RecordedMedia) => void;
}

export class NoteRecorder {
  state: "idle" | "recording" | "stopped" = "idle";
  stream: MediaStream | null = null;
  readonly maxMs: number;
  private env: Required<RecorderEnv>;
  private rec: RecorderLike | null = null;
  private chunks: Blob[] = [];
  private mime = "";
  private startedAt = 0;
  private cap: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private ctx: AudioContextLike | null = null;
  private analyser: AnalyserLike | null = null;
  private stopping: Promise<RecordedMedia> | null = null;

  constructor(
    readonly kind: MediaKind,
    private options: RecorderOptions = {},
  ) {
    this.env = { ...browserEnv(), ...(options.env ?? {}) } as Required<RecorderEnv>;
    this.maxMs = MAX_MS[kind];
  }

  /** Asks for the microphone (and camera) and starts recording. Throws `RecorderError`. */
  async start(): Promise<void> {
    if (this.state === "recording") return;
    const { getUserMedia, MediaRecorder: MR, supports } = this.env;
    if (!getUserMedia || !MR) throw new RecorderError("unsupported");
    const video = this.kind === "video";
    const mime = video ? pickVideoMime(supports) : pickAudioMime(supports);

    let stream: MediaStream;
    try {
      stream = await getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: video ? { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: "user" } : false,
      });
    } catch (e) {
      const name = (e as { name?: string } | null)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") throw new RecorderError("denied");
      if (name === "NotFoundError" || name === "OverconstrainedError") throw new RecorderError("no_device");
      throw new RecorderError("failed");
    }

    const opts: MediaRecorderOptions = video
      ? { audioBitsPerSecond: AUDIO_BITS, videoBitsPerSecond: VIDEO_BITS }
      : { audioBitsPerSecond: AUDIO_BITS };
    if (mime) opts.mimeType = mime;
    let rec: RecorderLike;
    try {
      rec = new MR(stream, opts);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      throw new RecorderError("unsupported");
    }

    this.stream = stream;
    this.rec = rec;
    this.chunks = [];
    this.mime = rec.mimeType || mime || (video ? "video/webm" : "audio/webm");
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.attachAnalyser(stream);
    rec.start(1000);
    this.state = "recording";
    this.startedAt = Date.now();
    this.stopping = null;
    this.ticker = setInterval(() => this.options.onTick?.(this.elapsedMs()), TICK_MS);
    this.cap = setTimeout(() => {
      void this.stop().then((m) => this.options.onAutoStop?.(m));
    }, this.maxMs);
  }

  private attachAnalyser(stream: MediaStream): void {
    const AC = this.env.AudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(analyser);
      this.ctx = ctx;
      this.analyser = analyser;
    } catch {
      this.ctx = null;
      this.analyser = null;
    }
  }

  elapsedMs(): number {
    if (this.state !== "recording") return 0;
    return Math.min(this.maxMs, Date.now() - this.startedAt);
  }

  /** Current microphone loudness per bar, 0..1 (all zero without Web Audio). */
  levels(bars = WAVE_BARS): number[] {
    const a = this.analyser;
    if (!a || this.state !== "recording") return new Array<number>(bars).fill(0);
    const data = new Uint8Array(a.frequencyBinCount);
    a.getByteFrequencyData(data);
    const per = Math.max(1, Math.floor(data.length / bars));
    return Array.from({ length: bars }, (_, i) => {
      let sum = 0;
      for (let j = 0; j < per; j++) sum += data[i * per + j] ?? 0;
      return Math.min(1, sum / per / 255);
    });
  }

  /** Stops and returns the recording (the same promise if called twice). */
  stop(): Promise<RecordedMedia> {
    if (this.stopping) return this.stopping;
    const rec = this.rec;
    if (!rec || this.state !== "recording") return Promise.reject(new RecorderError("failed"));
    const durationMs = this.elapsedMs();
    this.clearTimers();
    this.stopping = new Promise<RecordedMedia>((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime });
        this.release();
        this.state = "stopped";
        resolve({ kind: this.kind, blob, mime: this.mime, durationMs, bytes: blob.size });
      };
      try {
        if (rec.state !== "inactive") rec.stop();
        else rec.onstop?.();
      } catch {
        rec.onstop?.();
      }
    });
    return this.stopping;
  }

  /** "বাদ": throws the recording away and frees the microphone. */
  cancel(): void {
    this.clearTimers();
    const rec = this.rec;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        /* already stopped */
      }
    }
    this.chunks = [];
    this.release();
    this.state = "idle";
  }

  private clearTimers(): void {
    if (this.cap) clearTimeout(this.cap);
    if (this.ticker) clearInterval(this.ticker);
    this.cap = null;
    this.ticker = null;
  }

  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.rec = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.analyser = null;
  }
}
