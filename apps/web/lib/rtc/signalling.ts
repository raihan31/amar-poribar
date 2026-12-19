import type { FrameOf } from "@/lib/realtime/protocol";
import type { RealtimeValue } from "@/lib/realtime/useRealtime";

/**
 * Typed wrappers over the realtime socket for `call.*` frames (SRS §5.4, §8.4).
 * Decision: the accept/reject frames are `call.accepted` / `call.rejected`, the names the shared WS schema allows.
 * Frames addressed to one peer carry `to`; the server adds `from` when relaying.
 */
export type SignalType =
  "call.invite" | "call.accepted" | "call.rejected" | "call.offer" | "call.answer" | "call.ice" | "call.end";
export type CallSignal = FrameOf<"call.invite"> & {
  from?: string | { id: string; name?: string | null };
  to?: string;
  sdp?: string;
  candidate?: RTCIceCandidateInit | null;
  reason?: string;
  audioOnly?: boolean;
};

export function signalSender(rt: Pick<RealtimeValue, "send">) {
  const send = (frame: Record<string, unknown>) => rt.send(frame as Parameters<RealtimeValue["send"]>[0]);
  return {
    invite: (callId: string, to: string[], audioOnly = false) => send({ t: "call.invite", callId, to, audioOnly }),
    accept: (callId: string, to?: string) => send({ t: "call.accepted", callId, ...(to ? { to } : {}) }),
    reject: (callId: string, to?: string, reason?: string) =>
      send({ t: "call.rejected", callId, ...(to ? { to } : {}), ...(reason ? { reason } : {}) }),
    offer: (callId: string, to: string, sdp: string) => send({ t: "call.offer", callId, to, sdp }),
    answer: (callId: string, to: string, sdp: string) => send({ t: "call.answer", callId, to, sdp }),
    ice: (callId: string, to: string, candidate: RTCIceCandidateInit | null) =>
      send({ t: "call.ice", callId, to, candidate }),
    end: (callId: string) => send({ t: "call.end", callId }),
  };
}
export type SignalSender = ReturnType<typeof signalSender>;

export function senderId(frame: CallSignal): string | null {
  const f = frame.from;
  return typeof f === "string" ? f : (f?.id ?? null);
}
export function senderName(frame: CallSignal): string | null {
  const f = frame.from;
  return typeof f === "object" && f ? (f.name ?? null) : null;
}
