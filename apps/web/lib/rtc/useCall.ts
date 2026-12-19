"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FrameOf } from "@/lib/realtime/protocol";
import { useRealtime } from "@/lib/realtime/useRealtime";
import { PeerMesh } from "./PeerMesh";
import { createIceProvider } from "./ice";
import { senderId, signalSender, type CallSignal } from "./signalling";
import {
  Adaptation,
  STATS_INTERVAL_MS,
  START_CONSTRAINTS,
  StatsSampler,
  applyMode,
  qualityOf,
  type Quality,
  type VideoMode,
} from "./stats";

export type CallStatus = "preparing" | "ringing" | "connected" | "ended" | "busy" | "denied" | "full" | "failed";
export type Joiner = { id: string; status: "joining" | "joined" };

export interface UseCallOptions {
  callId: string;
  myId: string;
  /** Outgoing call: the people to invite. */
  invite?: string[];
  /** Incoming call that I accepted: the caller. */
  from?: string;
  /** Skip the camera (audio-only choice, FR-VIDEO-09). */
  audioOnly?: boolean;
}

export interface CallState {
  status: CallStatus;
  localStream: MediaStream | null;
  remotes: Record<string, MediaStream>;
  joiners: Joiner[];
  micOn: boolean;
  camOn: boolean;
  quality: Quality;
  mode: VideoMode;
  elapsedSec: number;
  busyUser: string | null;
}

const ice = createIceProvider();

export function useCall(opts: UseCallOptions) {
  const { callId, myId, invite, from, audioOnly = false } = opts;
  const rt = useRealtime();
  const rtRef = useRef(rt);
  useEffect(() => {
    rtRef.current = rt;
  }, [rt]);
  const [state, setState] = useState<CallState>({
    status: "preparing",
    localStream: null,
    remotes: {},
    joiners: [...(invite ?? []), ...(from ? [from] : [])].map((id) => ({ id, status: "joining" })),
    micOn: true,
    camOn: !audioOnly,
    quality: "none",
    mode: "normal",
    elapsedSec: 0,
    busyUser: null,
  });
  const patch = useCallback((p: Partial<CallState> | ((s: CallState) => Partial<CallState>)) => {
    setState((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) }));
  }, []);
  const ctl = useRef<{ end: (notify?: boolean) => void; local: MediaStream | null }>({ end: () => {}, local: null });
  const inviteKey = (invite ?? []).join(",");

  useEffect(() => {
    let disposed = false;
    const signals = signalSender({ send: (f, o) => rtRef.current.send(f, o) });
    const adaptation = new Adaptation();
    const sampler = new StatsSampler();
    let mesh: PeerMesh | null = null;
    let local: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let statsTimer: ReturnType<typeof setInterval> | undefined;
    let startedAt = 0;
    const unsubs: Array<() => void> = [];

    const joined = (id: string) =>
      patch((s) => ({
        joiners: s.joiners.some((j) => j.id === id)
          ? s.joiners.map((j) => (j.id === id ? { ...j, status: "joined" as const } : j))
          : [...s.joiners, { id, status: "joined" as const }],
      }));

    const markConnected = () => {
      if (startedAt) return;
      startedAt = Date.now();
      patch({ status: "connected", quality: "good" });
      timer = setInterval(() => patch({ elapsedSec: Math.floor((Date.now() - startedAt) / 1000) }), 1000);
    };

    const finish = (status: CallStatus, notify: boolean) => {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      clearInterval(statsTimer);
      unsubs.forEach((u) => u());
      mesh?.close();
      local?.getTracks().forEach((t) => t.stop());
      if (notify) void signals.end(callId).catch(() => {});
      setState((s) => ({ ...s, status, localStream: null, remotes: {} }));
    };
    ctl.current.end = (notify = true) => finish("ended", notify);

    const ensurePeer = async (id: string): Promise<boolean> => {
      const ok = await mesh!.addPeer(id);
      if (!ok) void signals.reject(callId, id, "full").catch(() => {});
      return ok;
    };

    async function start() {
      // 1. Media: camera + mic, falling back to the mic alone (FR-VIDEO-09).
      try {
        const video = audioOnly ? false : { ...START_CONSTRAINTS };
        try {
          local = await navigator.mediaDevices.getUserMedia({ audio: true, video });
        } catch (e) {
          if (audioOnly || (e as DOMException)?.name === "NotAllowedError") throw e;
          local = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      } catch {
        if (!disposed) patch({ status: "denied" });
        disposed = true;
        return;
      }
      if (disposed) return local.getTracks().forEach((t) => t.stop());
      ctl.current.local = local;
      patch({ localStream: local, camOn: local.getVideoTracks().length > 0 });

      // 2. Mesh + signalling listeners.
      mesh = new PeerMesh({
        callId,
        myId,
        signals,
        localStream: local,
        createPc: async () => {
          const pc = new RTCPeerConnection(await ice.configuration());
          return pc;
        },
        onStream: (id, stream) => {
          patch((s) => ({ remotes: { ...s.remotes, [id]: stream } }));
          joined(id);
        },
        onState: (id, st) => {
          if (st === "connected") {
            joined(id);
            markConnected();
          } else if (st === "failed" || st === "disconnected") patch({ quality: "none" });
        },
        onPeerRemoved: (id) =>
          patch((s) => {
            const { [id]: _gone, ...remotes } = s.remotes;
            return { remotes, joiners: s.joiners.filter((j) => j.id !== id) };
          }),
      });
      const mine = (f: CallSignal) => f.callId === callId;
      const on = <T extends Parameters<typeof rt.on>[0]>(type: T, h: (f: CallSignal) => void) =>
        unsubs.push(rtRef.current.on(type, (f) => mine(f as CallSignal) && h(f as CallSignal)));

      on("call.accepted", (f) => {
        const id = senderId(f);
        if (id) void ensurePeer(id).then((ok) => ok && patch({ status: "ringing" }));
      });
      on("call.rejected", (f) => {
        const id = senderId(f);
        if (f.reason === "busy") return (finish("busy", false), patch({ busyUser: id }));
        if (id) patch((s) => ({ joiners: s.joiners.filter((j) => j.id !== id) }));
        if (!mesh?.size && (invite?.length ?? 0) <= 1) finish("ended", false);
      });
      on("call.offer", (f) => {
        const id = senderId(f);
        if (!id || !f.sdp) return;
        void ensurePeer(id).then(async (ok) => {
          if (ok) await mesh!.handleDescription(id, { type: "offer", sdp: f.sdp! }).catch(() => {});
        });
      });
      on("call.answer", (f) => {
        const id = senderId(f);
        if (id && f.sdp) void mesh!.handleDescription(id, { type: "answer", sdp: f.sdp }).catch(() => {});
      });
      on("call.ice", (f) => {
        const id = senderId(f);
        if (id) void mesh!.handleCandidate(id, f.candidate ?? null).catch(() => {});
      });
      on("call.end", (f) => {
        const id = senderId(f);
        if (id && mesh!.has(id) && mesh!.size > 1) mesh!.removePeer(id);
        else finish("ended", false);
      });
      // A refused frame (for example `busy` as an error) ends the attempt.
      unsubs.push(
        rtRef.current.on("err", (f: FrameOf<"err">) => {
          if (f.code === "busy") finish("busy", false);
        }),
      );

      // 3. Start: callee accepts, caller invites.
      patch({ status: "ringing" });
      try {
        if (from) {
          await ensurePeer(from);
          await signals.accept(callId, from);
        } else if (invite?.length) {
          await signals.invite(callId, invite, audioOnly);
        }
      } catch {
        finish("failed", false);
        return;
      }

      // 4. Quality sampling every 2 s with adaptation (SRS §8.5).
      statsTimer = setInterval(async () => {
        const [pc] = mesh?.connections() ?? [];
        if (!pc) return;
        const sample = await sampler.sample(pc, Date.now()).catch(() => null);
        if (!sample || disposed) return;
        const before = adaptation.mode;
        const mode = adaptation.update(sample.lossPct, Date.now());
        patch({ quality: qualityOf(sample, true), mode });
        if (mode !== before) {
          const senders = (mesh?.connections() ?? []).flatMap((c) => c.getSenders());
          void applyMode(senders, mode, local?.getVideoTracks()[0] ?? null).catch(() => {});
        }
      }, STATS_INTERVAL_MS);
    }
    void start();

    const onUnload = () => ctl.current.end(true);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      if (!disposed) finish("ended", true);
    };
    // The call is identified by its id; options are read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, myId, inviteKey, from, audioOnly]);

  const toggleMic = useCallback(() => {
    const tracks = ctl.current.local?.getAudioTracks() ?? [];
    const on = !tracks.every((t) => t.enabled);
    tracks.forEach((t) => (t.enabled = on));
    patch({ micOn: on });
  }, [patch]);
  const toggleCam = useCallback(() => {
    const tracks = ctl.current.local?.getVideoTracks() ?? [];
    if (!tracks.length) return;
    const on = !tracks.every((t) => t.enabled);
    tracks.forEach((t) => (t.enabled = on));
    patch({ camOn: on });
  }, [patch]);
  const end = useCallback(() => ctl.current.end(true), []);

  return { ...state, toggleMic, toggleCam, end };
}
