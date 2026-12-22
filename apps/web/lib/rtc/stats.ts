/** Low-bandwidth adaptation (FR-VIDEO-06, SRS §8.5). */
export type VideoMode = "normal" | "low" | "audio";

export const STATS_INTERVAL_MS = 2_000;
export const START_CONSTRAINTS = { width: 640, height: 360, frameRate: 15 } as const;
export const LOW_HEIGHT_SCALE = 1.5; // 360p -> 240p
export const MAX_VIDEO_BITRATE = 400_000;
export const LOSS_LOW = 8;
export const LOSS_AUDIO = 15;
export const AUDIO_AFTER_MS = 5_000;
export const RECOVER_LOSS = 5;
export const RECOVER_AFTER_MS = 10_000;

/** Pure state machine: feed it one loss sample (percent) at a time. */
export class Adaptation {
  mode: VideoMode = "normal";
  private highSince: number | null = null;
  private goodSince: number | null = null;

  update(lossPct: number, now: number): VideoMode {
    if (lossPct > LOSS_AUDIO) this.highSince ??= now;
    else this.highSince = null;
    if (lossPct < RECOVER_LOSS) this.goodSince ??= now;
    else this.goodSince = null;

    if (this.mode === "audio") {
      if (this.goodSince !== null && now - this.goodSince >= RECOVER_AFTER_MS) {
        this.mode = "normal";
        this.goodSince = null;
        this.highSince = null;
      }
      return this.mode;
    }
    if (this.highSince !== null && now - this.highSince >= AUDIO_AFTER_MS) {
      this.mode = "audio";
      this.goodSince = null;
    } else if (lossPct > LOSS_LOW) {
      this.mode = "low";
    } else if (this.mode === "low" && this.goodSince !== null && now - this.goodSince >= RECOVER_AFTER_MS) {
      this.mode = "normal";
    }
    return this.mode;
  }
}

export interface QualitySample {
  lossPct: number;
  rttMs: number | null;
  bitrate: number;
}
export type Quality = "good" | "weak" | "none";

export function qualityOf(s: QualitySample | null, connected: boolean): Quality {
  if (!connected || !s) return connected ? "good" : "none";
  if (s.lossPct > LOSS_AUDIO || (s.rttMs !== null && s.rttMs > 800)) return "none";
  if (s.lossPct > 5 || (s.rttMs !== null && s.rttMs > 400)) return "weak";
  return "good";
}

interface Totals {
  lost: number;
  received: number;
  bytes: number;
  at: number;
}

/** Turns successive `getStats()` reports into loss %, RTT and bitrate for the interval between them. */
export class StatsSampler {
  private prev: Totals | null = null;

  async sample(pc: Pick<RTCPeerConnection, "getStats">, now: number): Promise<QualitySample | null> {
    const report = await pc.getStats();
    let lost = 0;
    let received = 0;
    let bytes = 0;
    let rtt: number | null = null;
    report.forEach((r: Record<string, unknown>) => {
      if (r.type === "inbound-rtp") {
        lost += Number(r.packetsLost ?? 0);
        received += Number(r.packetsReceived ?? 0);
      } else if (r.type === "outbound-rtp") {
        bytes += Number(r.bytesSent ?? 0);
      } else if (r.type === "remote-inbound-rtp" && typeof r.roundTripTime === "number") {
        rtt = r.roundTripTime * 1000;
      } else if (r.type === "candidate-pair" && r.state === "succeeded" && rtt === null) {
        if (typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime * 1000;
      }
    });
    const prev = this.prev;
    this.prev = { lost, received, bytes, at: now };
    if (!prev) return null;
    const dLost = Math.max(0, lost - prev.lost);
    const dRecv = Math.max(0, received - prev.received);
    const total = dLost + dRecv;
    const secs = Math.max(0.001, (now - prev.at) / 1000);
    return {
      lossPct: total === 0 ? 0 : (dLost / total) * 100,
      rttMs: rtt,
      bitrate: Math.max(0, ((bytes - prev.bytes) * 8) / secs),
    };
  }
}

/** Applies a mode to every video sender: 360p/15fps/400 kbps, 240p, or no video at all. */
export async function applyMode(senders: RTCRtpSender[], mode: VideoMode, videoTrack: MediaStreamTrack | null) {
  await Promise.all(
    senders
      .filter((s) => s.track?.kind === "video" || (s.track === null && videoTrack !== null))
      .map(async (s) => {
        if (mode === "audio") {
          await s.replaceTrack(null);
          return;
        }
        if (s.track === null && videoTrack) await s.replaceTrack(videoTrack);
        const p = s.getParameters();
        p.encodings = p.encodings?.length ? p.encodings : [{}];
        p.encodings[0]!.maxBitrate = MAX_VIDEO_BITRATE;
        p.encodings[0]!.maxFramerate = START_CONSTRAINTS.frameRate;
        p.encodings[0]!.scaleResolutionDownBy = mode === "low" ? LOW_HEIGHT_SCALE : 1;
        await s.setParameters(p);
      }),
  );
}
