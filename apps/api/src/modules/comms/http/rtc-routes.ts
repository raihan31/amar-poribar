import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { tooManyRequests } from "../../../platform/errors.js";
import type { Flags } from "../../../platform/flags/flags.js";
import { requireFlag } from "../../../platform/flags/flags.js";
import type { Limiter } from "../../../platform/rate-limit/limiter.js";
import { LIMITS } from "../../../platform/rate-limit/limits.js";
import { generateIceServers, type TurnConfig } from "../infra/turn-credentials.js";

const IceResponse = z.object({
  ttlSeconds: z.number().int().positive(),
  iceServers: z.array(
    z.object({ urls: z.array(z.string()), username: z.string().optional(), credential: z.string().optional() }),
  ),
});

export interface RtcRouteDeps {
  flags: Flags;
  limiter: Limiter;
  clock: () => Date;
  turn: TurnConfig;
}

/** `GET /v1/rtc/ice` (FR-VIDEO-03, DEC-08): STUN/TURN servers with expiring credentials. Flag `comms_video_calls`. */
export function rtcRoutes(app: FastifyInstance, deps: RtcRouteDeps): void {
  app.get(
    "/v1/rtc/ice",
    {
      preHandler: [app.authenticate, requireFlag(deps.flags, "comms_video_calls")],
      schema: { response: { "2xx": IceResponse } },
    },
    async (req) => {
      const hit = await deps.limiter.hit(`rtc:ice:${req.user.sub}`, LIMITS.iceServersPerHour);
      if (!hit.allowed) throw tooManyRequests("rate_limited", hit.retryAfterSeconds);
      return generateIceServers(deps.turn, req.user.sub, deps.clock());
    },
  );
}
