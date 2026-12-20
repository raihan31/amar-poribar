import { maskPhones } from "../../../platform/logger.js";

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  /** string is sent as-is (form bodies); objects are sent as JSON. */
  body?: string | Record<string, unknown>;
}

export interface HttpResponse {
  status: number;
  text: string;
  json: unknown;
}

export interface HttpLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
}

export interface HttpClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  logger?: HttpLogger;
  /** Retries after a 5xx or network failure. */
  retries?: number;
}

export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>;

const SECRET_HEADERS = /^(authorization|x-app-key|password|username)$/i;

/** Outbound client for gateway calls: 10 s timeout, one retry on 5xx, phone numbers masked in logs. */
export function createHttpClient(o: HttpClientOptions = {}): HttpClient {
  const f = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 10_000;
  const retries = o.retries ?? 1;
  return async (req) => {
    const isJson = req.body !== undefined && typeof req.body !== "string";
    const body = req.body === undefined ? undefined : isJson ? JSON.stringify(req.body) : (req.body as string);
    const headers: Record<string, string> = {
      accept: "application/json",
      ...(isJson ? { "content-type": "application/json" } : {}),
      ...req.headers,
    };
    let last: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await f(req.url, {
          method: req.method,
          headers,
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        o.logger?.info(
          {
            gateway: {
              method: req.method,
              url: req.url,
              attempt,
              status: res.status,
              request: body === undefined ? undefined : maskPhones(redactSecrets(body)),
              response: maskPhones(text),
              headers: Object.keys(headers).filter((h) => !SECRET_HEADERS.test(h)),
            },
          },
          "gateway call",
        );
        if (res.status >= 500 && attempt < retries) continue;
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        return { status: res.status, text, json };
      } catch (e) {
        last = e;
        if (attempt >= retries) break;
      }
    }
    throw new Error(`gateway request failed: ${last instanceof Error ? last.message : String(last)}`);
  };
}

function redactSecrets(s: string): string {
  return s.replace(/(store_passwd|app_secret|password)(["']?\s*[:=]\s*["']?)[^"'&,}\s]+/gi, "$1$2[redacted]");
}

/** "123.45" style decimal string to integer paisa without float drift. */
export function takaToPaisa(v: unknown): number | undefined {
  const s = typeof v === "number" ? v.toFixed(2) : typeof v === "string" ? v.trim() : "";
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}

export function paisaToTaka(p: number): string {
  return `${Math.floor(p / 100)}.${String(p % 100).padStart(2, "0")}`;
}
