import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * Stand-in for the API's `GET /v1/ws` (SRS §5.4) until T-COMM ships it: used by unit tests and by
 * `AP_MOCK=1` (started from `instrumentation.ts`).
 *
 * - First frame must be `auth` within `authTimeoutMs` (5 s), else close 4401; a token rejected by
 *   `acceptToken` also closes 4401.
 * - `ping` → `pong`; no ping for `idleTimeoutMs` (60 s) closes the socket and marks the user offline.
 * - State-changing client frames (`typing`, `msg.read`, `presence.hide`, `call.*`) are acked by id
 *   and fanned out to the rest of the family; unknown types are ignored.
 * - On auth/close every other socket of the family gets a `presence` frame.
 */
export interface MockWsOptions {
  port?: number;
  path?: string;
  authTimeoutMs?: number;
  idleTimeoutMs?: number;
  /** Maps a token to a user id, or null to reject. Default: any non-empty token except "expired"; user id = token. */
  acceptToken?: (token: string) => string | null;
}

export interface MockClient {
  socket: WebSocket;
  userId: string | null;
  familyId: string | null;
  deviceId: string | null;
  received: Array<Record<string, unknown>>;
}

export interface MockWsServer {
  url: string;
  port: number;
  clients: Set<MockClient>;
  /** Sends a server frame (envelope `id`/`ts` added) to every authed client of `familyId`, or all. */
  broadcast(frame: Record<string, unknown>, familyId?: string): void;
  close(): Promise<void>;
}

const STATEFUL = new Set(["typing", "msg.read", "presence.hide"]);

function envelope(frame: Record<string, unknown>): string {
  return JSON.stringify({ id: randomUUID(), ts: new Date().toISOString(), ...frame });
}

export function startMockWsServer(options: MockWsOptions = {}): Promise<MockWsServer> {
  const path = options.path ?? "/v1/ws";
  const authTimeoutMs = options.authTimeoutMs ?? 5_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
  const acceptToken = options.acceptToken ?? ((t: string) => (t && t !== "expired" ? t : null));
  const clients = new Set<MockClient>();
  const wss = new WebSocketServer({ port: options.port ?? 0, path });

  const familyPeers = (c: MockClient) => [...clients].filter((o) => o !== c && o.userId && o.familyId === c.familyId);

  const sendPresence = (c: MockClient, online: boolean) => {
    for (const peer of familyPeers(c)) peer.socket.send(envelope({ t: "presence", userId: c.userId, online }));
  };

  wss.on("connection", (socket) => {
    const client: MockClient = { socket, userId: null, familyId: null, deviceId: null, received: [] };
    clients.add(client);
    const authTimer = setTimeout(() => socket.close(4401, "auth timeout"), authTimeoutMs);
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const touch = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => socket.close(4000, "idle"), idleTimeoutMs);
    };

    socket.on("message", (data) => {
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return;
      }
      client.received.push(frame);
      const t = String(frame.t ?? "");

      if (!client.userId) {
        const userId = t === "auth" ? acceptToken(String(frame.token ?? "")) : null;
        if (!userId) {
          socket.close(4401, "unauthorized");
          return;
        }
        clearTimeout(authTimer);
        client.userId = userId;
        client.familyId = String(frame.familyId ?? "");
        client.deviceId = String(frame.deviceId ?? "");
        touch();
        sendPresence(client, true);
        return;
      }

      if (t === "ping") {
        touch();
        socket.send(envelope({ t: "pong" }));
        return;
      }
      if (t === "auth.refresh") {
        if (!acceptToken(String(frame.token ?? ""))) socket.close(4401, "unauthorized");
        return;
      }
      if (STATEFUL.has(t) || t.startsWith("call.")) {
        if (typeof frame.id === "string") socket.send(JSON.stringify({ t: "ack", id: frame.id }));
        if (t === "presence.hide") return;
        const payload = { ...frame };
        delete payload.id;
        delete payload.ts;
        for (const peer of familyPeers(client)) peer.socket.send(envelope({ ...payload, userId: client.userId }));
      }
    });

    socket.on("close", () => {
      clearTimeout(authTimer);
      if (idleTimer) clearTimeout(idleTimer);
      clients.delete(client);
      if (client.userId) sendPresence(client, false);
    });
  });

  return new Promise((resolve, reject) => {
    wss.once("error", reject);
    wss.once("listening", () => {
      const port = (wss.address() as AddressInfo).port;
      resolve({
        url: `ws://localhost:${port}${path}`,
        port,
        clients,
        broadcast(frame, familyId) {
          for (const c of clients) {
            if (c.userId && (!familyId || c.familyId === familyId)) c.socket.send(envelope(frame));
          }
        },
        close: () =>
          new Promise<void>((done) => {
            for (const c of clients) c.socket.terminate();
            wss.close(() => done());
          }),
      });
    });
  });
}
