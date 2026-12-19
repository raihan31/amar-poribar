import { createHmac } from "node:crypto";

export interface TurnConfig {
  /** `TURN_URLS`: stun:, turn: and turns: URLs. */
  urls: readonly string[];
  /** `TURN_SECRET`, shared with coturn `static-auth-secret`. Without it only STUN is offered. */
  secret?: string | undefined;
  ttlSeconds: number;
}

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface IceServers {
  iceServers: IceServer[];
  ttlSeconds: number;
}

/**
 * coturn `use-auth-secret` credentials (DEC-08): `username = "{expiry}:{userId}"`,
 * `credential = base64(HMAC-SHA1(secret, username))`, `expiry` in Unix seconds.
 */
export function generateIceServers(cfg: TurnConfig, userId: string, now: Date): IceServers {
  const stun = cfg.urls.filter((u) => /^stuns?:/i.test(u));
  const turn = cfg.urls.filter((u) => /^turns?:/i.test(u));
  const iceServers: IceServer[] = [];
  if (stun.length > 0) iceServers.push({ urls: stun });
  if (turn.length > 0 && cfg.secret) {
    const expiry = Math.floor(now.getTime() / 1000) + cfg.ttlSeconds;
    const username = `${expiry}:${userId}`;
    const credential = createHmac("sha1", cfg.secret).update(username).digest("base64");
    iceServers.push({ urls: turn, username, credential });
  }
  return { iceServers, ttlSeconds: cfg.ttlSeconds };
}
