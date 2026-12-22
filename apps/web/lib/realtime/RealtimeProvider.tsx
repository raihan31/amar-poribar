"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiProblem, notifySessionExpired } from "@/lib/api/errors";
import { useFamily } from "@/components/shell/useFamily";
import { applyFrame, catchUp } from "./bridge";
import { RealtimeSocket, type RealtimeSocketOptions, type RealtimeStatus } from "./socket";
import { RealtimeContext, offlineRealtime, type RealtimeValue } from "./useRealtime";

const noop = () => {};

export interface RealtimeProviderProps {
  children: ReactNode;
  /** Defaults to `NEXT_PUBLIC_WS_URL`; with neither set, realtime stays off and screens fall back to polling. */
  url?: string;
  /** Test seam: replaces the browser WebSocket. */
  createSocket?: RealtimeSocketOptions["createSocket"];
  getToken?: RealtimeSocketOptions["getToken"];
}

/**
 * One socket for the active family (mounted inside `FamilyProvider`, which renders only when a
 * family is active). Switching family closes the old socket and opens a new one.
 */
export function RealtimeProvider({ children, url, createSocket, getToken }: RealtimeProviderProps) {
  const { family, me } = useFamily();
  const qc = useQueryClient();
  const wsUrl = url ?? process.env.NEXT_PUBLIC_WS_URL;
  const meId = typeof me?.id === "string" ? me.id : null;
  // Creating the socket has no side effects; the effect below connects and closes it.
  const socket = useMemo(
    () =>
      wsUrl
        ? new RealtimeSocket({
            url: wsUrl,
            familyId: family.id,
            createSocket,
            getToken,
            onSessionExpired: () => notifySessionExpired(new ApiProblem(401, "session_expired", "Session expired")),
          })
        : null,
    [wsUrl, family.id, createSocket, getToken],
  );
  const subscribe = useCallback((cb: () => void) => socket?.onStatus(cb) ?? noop, [socket]);
  const status = useSyncExternalStore<RealtimeStatus>(
    subscribe,
    () => socket?.getStatus() ?? "closed",
    () => "closed",
  );

  useEffect(() => {
    if (!socket) return;
    const offFrames = socket.on("*", (frame) => applyFrame(qc, { familyId: family.id, meId }, frame));
    const offOpen = socket.onOpen((reconnect) => {
      if (reconnect) void catchUp(qc, family.id);
    });
    socket.connect();
    return () => {
      offFrames();
      offOpen();
      socket.close();
    };
  }, [socket, family.id, meId, qc]);

  const value = useMemo<RealtimeValue>(
    () =>
      socket
        ? {
            status,
            send: (frame, options) => socket.send(frame, options),
            on: (type, handler) => socket.on(type, handler),
          }
        : offlineRealtime,
    [socket, status],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
