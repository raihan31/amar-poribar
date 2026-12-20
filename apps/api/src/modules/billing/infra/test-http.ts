import { createHttpClient, type HttpClient } from "./http-client.js";

export interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}
type Handler = (r: Recorded) => { status?: number; body: unknown };

/** nock-style fixture server: a fetch stand-in routing by "METHOD path-prefix". */
export function fixtureHttp(routes: Record<string, Handler | { status?: number; body: unknown }>) {
  const calls: Recorded[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const rec: Recorded = {
      method: String(init.method),
      url,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === "string" ? init.body : "",
    };
    calls.push(rec);
    const path = new URL(url).pathname;
    const key = Object.keys(routes).find((k) => `${rec.method} ${path}`.startsWith(k));
    if (!key) return new Response("no fixture", { status: 404 });
    const h = routes[key]!;
    const r = typeof h === "function" ? h(rec) : h;
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  const http: HttpClient = createHttpClient({ fetch: f });
  return { http, calls };
}
