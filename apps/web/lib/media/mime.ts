/**
 * Recording formats (T-WEB-34 step 1, FR-VNOTE-02, FR-VMSG-01). AAC in MP4 first (Safari, and what
 * the Android app records), then WebM/Opus (Chrome, Firefox). The API accepts both families.
 */
export const AUDIO_MIMES = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/webm"] as const;
export const VIDEO_MIMES = ["video/mp4", "video/webm;codecs=vp8,opus"] as const;

export type Supports = (mime: string) => boolean;

function browserSupports(): Supports | null {
  const MR = (globalThis as { MediaRecorder?: { isTypeSupported?: Supports } }).MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== "function") return null;
  return (m) => MR.isTypeSupported!(m);
}

function pick(list: readonly string[], supports: Supports | null): string | null {
  if (!supports) return null;
  return list.find((m) => supports(m)) ?? null;
}

/** First audio type this browser can record, or `null` (no MediaRecorder / nothing supported). */
export function pickAudioMime(supports: Supports | null = browserSupports()): string | null {
  return pick(AUDIO_MIMES, supports);
}

/** First video type this browser can record, or `null`. */
export function pickVideoMime(supports: Supports | null = browserSupports()): string | null {
  return pick(VIDEO_MIMES, supports);
}

/**
 * The type sent to the API and used as the upload `Content-Type` (T-WEB §0.5): `audio/mp4`,
 * `audio/webm;codecs=opus`, `video/mp4` or `video/webm`. Browsers' WebM audio is always Opus.
 */
export function uploadMime(recorded: string): string {
  const essence = recorded.split(";")[0]!.trim().toLowerCase();
  if (essence === "audio/webm") return "audio/webm;codecs=opus";
  if (essence === "audio/x-m4a" || essence === "audio/aac") return "audio/mp4";
  return essence;
}
