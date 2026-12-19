import { readFileSync } from "node:fs";
import { SENTINEL_PREFIXES } from "@amar-poribar/shared";

/**
 * Staff data boundary crawler (T-ADM-13, AC-31, SRS 11.3). Lists every operation under `/admin/v1` in
 * `openapi.json`, calls each one through a fixture mapping and reports any response that carries private data.
 * Other admin tests can reuse it (`adminOperations`, `findLeaks`, `crawl`).
 */

export const METHODS = ["get", "post", "put", "patch", "delete"] as const;
export type Method = (typeof METHODS)[number];

export interface Operation {
  /** `"METHOD /admin/v1/..."` exactly as in the OpenAPI document. */
  key: string;
  method: Method;
  path: string;
}

export interface OpenApiDoc {
  paths: Record<string, Partial<Record<Method, object>>>;
}

export function loadOpenApi(url: URL): OpenApiDoc {
  return JSON.parse(readFileSync(url, "utf8")) as OpenApiDoc;
}

/** Every operation under `/admin/v1` (any method). */
export function adminOperations(doc: OpenApiDoc): Operation[] {
  return Object.entries(doc.paths)
    .filter(([path]) => path.startsWith("/admin/v1/"))
    .flatMap(([path, item]) =>
      METHODS.filter((m) => item[m]).map((method) => ({ key: `${method.toUpperCase()} ${path}`, method, path })),
    );
}

/** What to send to one operation. */
export interface CrawlRequest {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  /** `none` sends no token (the staff sign-in routes); `spare` uses a token set aside for sign-out. Default `staff`. */
  auth?: "staff" | "none" | "spare";
  /**
   * 0 read, 1 changes data, 2 destructive (runs last). Actions run against the disposable fixture database in
   * this order instead of inside a rolled-back transaction, because the app holds its own connections.
   */
  phase?: 0 | 1 | 2;
}

export type RouteMap<Ctx> = Record<string, (ctx: Ctx) => CrawlRequest>;

/** Operations of the document that have no fixture mapping, as keys. Empty when every route is covered. */
export function missingFixtures<Ctx>(ops: Operation[], map: RouteMap<Ctx>): string[] {
  return ops.map((o) => o.key).filter((k) => !(k in map));
}

export const missingMessage = (missing: string[]) =>
  `admin routes without a crawler fixture (add them to ADMIN_ROUTE_MAP): ${missing.join(", ")}`;

export interface Injectable {
  inject(opts: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    url: string;
    headers?: Record<string, string>;
    payload?: object;
  }): PromiseLike<{ statusCode: number; body: string; headers: Record<string, unknown> }>;
}

export interface Observation {
  key: string;
  as: string;
  status: number;
  /** Status line, headers and body as one string: what the leak scan looks at. */
  text: string;
}

export interface CrawlOptions<Ctx> {
  app: Injectable;
  ops: Operation[];
  map: RouteMap<Ctx>;
  ctx: Ctx;
  /** Role name to bearer token; every operation is called once per role, `staff_owner` first. */
  tokens: Record<string, string>;
  /** Roles that also call mutating operations (the rest only call reads). */
  writerRoles?: string[];
  spareToken?: string;
}

function fill(path: string, params: Record<string, string> = {}, key: string): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params[name];
    if (!v) throw new Error(`crawler fixture for ${key} has no value for {${name}}`);
    return encodeURIComponent(v);
  });
}

export async function crawl<Ctx>(o: CrawlOptions<Ctx>): Promise<Observation[]> {
  const writers = new Set(o.writerRoles ?? ["staff_owner"]);
  const planned = o.ops
    .map((op) => ({ op, req: o.map[op.key]!(o.ctx) }))
    .sort((a, b) => (a.req.phase ?? 0) - (b.req.phase ?? 0));
  const out: Observation[] = [];
  for (const { op, req } of planned) {
    const qs = new URLSearchParams(req.query ?? {}).toString();
    const url = fill(op.path, req.params, op.key) + (qs ? `?${qs}` : "");
    const roles = Object.keys(o.tokens).filter((r) => op.method === "get" || writers.has(r));
    const callers = req.auth === "none" ? ["anonymous"] : req.auth === "spare" ? ["spare"] : roles;
    for (const as of callers) {
      const token = as === "anonymous" ? undefined : as === "spare" ? o.spareToken : o.tokens[as];
      const res = await o.app.inject({
        method: op.method.toUpperCase() as "GET",
        url,
        ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
        ...(req.body !== undefined ? { payload: req.body as object } : {}),
      });
      out.push({
        key: op.key,
        as,
        status: res.statusCode,
        text: `${res.statusCode}\n${JSON.stringify(res.headers)}\n${res.body}`,
      });
    }
  }
  return out;
}

export interface LeakRules {
  /** Exact private strings (planted sentinels, private ids). */
  sentinels: string[];
  /** Full phone numbers in any notation. */
  phones: string[];
}

// A full Bangladeshi mobile number: +8801XXXXXXXXX, 8801XXXXXXXXX or 01XXXXXXXXX. A masked phone (`•••123`) never matches.
const FULL_PHONE = /(?<![\d•])(?:\+?880|0)1\d{9}(?!\d)/;

/** Describes each leak in `text` (empty when clean). `where` names the source, e.g. a route or `audit_log`. */
export function findLeaks(where: string, text: string, rules: LeakRules): string[] {
  const hits: string[] = [];
  for (const s of rules.sentinels) if (text.includes(s)) hits.push(`${where}: contains "${s}"`);
  for (const p of rules.phones) if (text.includes(p)) hits.push(`${where}: contains phone ${p}`);
  for (const prefix of SENTINEL_PREFIXES)
    if (text.includes(prefix)) hits.push(`${where}: contains sentinel prefix ${prefix}`);
  const m = FULL_PHONE.exec(text);
  if (m) hits.push(`${where}: contains a full phone number (${m[0]})`);
  return hits;
}

export function leaksIn(observations: Observation[], rules: LeakRules): string[] {
  return observations.flatMap((ob) => findLeaks(`${ob.key} as ${ob.as} (${ob.status})`, ob.text, rules));
}
