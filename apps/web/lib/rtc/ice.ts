import { api } from "@/lib/api/client";

/** Response of `GET /v1/rtc/ice` (SRS §8.4): STUN/TURN servers whose credentials last one hour. */
export interface IceResponse {
  iceServers: RTCIceServer[];
  expiresAt: string;
}

/** Refetch when the credentials have less than this left (T-WEB-35 step 1). */
export const ICE_REFRESH_MARGIN_MS = 5 * 60_000;

export interface IceProviderOptions {
  fetcher?: () => Promise<IceResponse>;
  now?: () => number;
}

export const fetchIce = () => api<IceResponse>("/v1/rtc/ice");

/** Caches the ICE configuration and refreshes it when `expiresAt` is under five minutes away. */
export function createIceProvider({ fetcher = fetchIce, now = Date.now }: IceProviderOptions = {}) {
  let cached: IceResponse | null = null;
  let inflight: Promise<IceResponse> | null = null;

  const fresh = () => cached !== null && Date.parse(cached.expiresAt) - now() >= ICE_REFRESH_MARGIN_MS;

  return {
    /** `RTCConfiguration` for a new peer connection. */
    async configuration(): Promise<RTCConfiguration> {
      if (!fresh()) {
        inflight ??= fetcher().finally(() => {
          inflight = null;
        });
        cached = await inflight;
      }
      return { iceServers: cached!.iceServers };
    },
  };
}
