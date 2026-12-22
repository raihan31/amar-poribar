"use client";

import { createContext, useContext } from "react";
import type { FrameOf, ServerFrameType } from "./protocol";
import type { OutgoingFrame, RealtimeStatus } from "./socket";

export interface RealtimeValue {
  status: RealtimeStatus;
  send: (frame: OutgoingFrame, options?: { ack?: boolean }) => Promise<void>;
  /** Subscribes to one frame type (or `"*"`); returns the unsubscribe function. */
  on: <T extends ServerFrameType>(type: T | "*", handler: (frame: FrameOf<T>) => void) => () => void;
}

const noop = () => {};

/** Outside a provider (no active family, or tests) the socket is simply closed. */
export const offlineRealtime: RealtimeValue = {
  status: "closed",
  send: () => Promise.reject(new Error("realtime_unavailable")),
  on: () => noop,
};

export const RealtimeContext = createContext<RealtimeValue>(offlineRealtime);

export function useRealtime(): RealtimeValue {
  return useContext(RealtimeContext);
}
