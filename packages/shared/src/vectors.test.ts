import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Ajv } from "ajv";
import { SyncResponseSchema, VECTOR_SCHEMAS } from "./response-schemas.js";
import { ApiErrorSchema, SyncRequestSchema } from "./schemas.js";

const apiDir = new URL("../test-vectors/api/", import.meta.url);
const openapi = JSON.parse(readFileSync(new URL("../../../apps/api/openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, Record<string, { responses?: Record<string, unknown>; requestBody?: unknown }>>;
  components?: Record<string, unknown>;
};

interface Fixture {
  _operation: string;
  _kind: "request" | "response";
  _status: number;
  body: unknown;
}
/** A list of request/response cases, not one body per shape; checked by "sync fixtures match the schema" below. */
const SYNC_CASES_FILE = "sync.json";
const allFiles: string[] = readdirSync(fileURLToPath(apiDir));
const files = allFiles.filter((f: string): boolean => f.endsWith(".json") && f !== SYNC_CASES_FILE).sort();
const load = (f: string) => JSON.parse(readFileSync(new URL(f, apiDir), "utf8")) as Fixture;

/** The JSON schema OpenAPI declares for this fixture, when it declares one (it does not for every route yet). */
function openapiSchema(fx: Fixture): unknown {
  const [method, path] = fx._operation.split(" ") as [string, string];
  const op = openapi.paths[path]?.[method.toLowerCase()];
  if (!op) throw new Error(`${fx._operation} is not in apps/api/openapi.json`);
  type Media = { content?: Record<string, { schema?: unknown }> };
  const media = (fx._kind === "request" ? op.requestBody : op.responses?.[String(fx._status)]) as Media | undefined;
  return media?.content?.["application/json"]?.schema;
}

describe("contract vectors", () => {
  it("has one fixture per known shape", () => {
    expect(files).toEqual(
      Object.keys(VECTOR_SCHEMAS)
        .map((n) => `${n}.json`)
        .sort(),
    );
  });

  it.each(files)("every fixture validates against openapi.json and its schema: %s", (file) => {
    const fx = load(file);
    const name = file.replace(/\.json$/, "") as keyof typeof VECTOR_SCHEMAS;
    expect(fx._operation).toMatch(/^(GET|POST|PUT|PATCH|DELETE) \/\S+$/);

    // 1. The operation exists in the committed OpenAPI document; where it has a JSON schema, ajv must accept the body.
    const schema = openapiSchema(fx);
    if (schema) {
      const ajv = new Ajv({ strict: false, allErrors: true });
      const validate = ajv.compile({ ...(schema as object), components: openapi.components });
      expect(validate(fx.body), JSON.stringify(validate.errors)).toBe(true);
    }

    // 2. The Zod schema is the source of truth until routes declare response schemas.
    const result = VECTOR_SCHEMAS[name].safeParse(fx.body);
    expect(result.success, result.success ? "" : JSON.stringify(result.error.issues)).toBe(true);
  });

  it("fixtures carry only synthetic phone numbers", () => {
    for (const f of files) {
      const phones = JSON.stringify(load(f).body).match(/\+?8801\d{9}/g) ?? [];
      for (const p of phones) expect(p).toMatch(/^\+880170000\d{4}$/);
    }
  });

  it("rejects a draft missing a required field", () => {
    const fx = load("draft.json");
    const broken = { ...(fx.body as Record<string, unknown>) };
    delete broken.confidence;
    expect(VECTOR_SCHEMAS.draft.safeParse(broken).success).toBe(false);
  });
});

describe("sync fixtures", () => {
  interface SyncCase {
    name: string;
    request: unknown;
    status: number;
    response: unknown;
  }
  const doc = JSON.parse(readFileSync(new URL(SYNC_CASES_FILE, apiDir), "utf8")) as {
    _operation: string;
    cases: SyncCase[];
  };

  it("sync fixtures match the schema", () => {
    expect(openapi.paths["/v1/families/{familyId}/sync"]?.post).toBeDefined();
    expect(doc._operation).toBe("POST /v1/families/{familyId}/sync");
    expect(doc.cases.length).toBeGreaterThanOrEqual(12);
    for (const c of doc.cases) {
      expect(SyncRequestSchema.safeParse(c.request).success, c.name).toBe(true);
      const schema = c.status === 200 ? SyncResponseSchema : ApiErrorSchema;
      const result = schema.safeParse(c.response);
      expect(result.success, `${c.name}: ${result.success ? "" : JSON.stringify(result.error.issues)}`).toBe(true);
    }
    const codes = doc.cases.flatMap((c) =>
      c.status === 200 ? [] : [(c.response as { error: { code: string } }).error.code],
    );
    expect(codes).toEqual(expect.arrayContaining(["cursor_too_old", "clock_drift"]));
    const reasons = doc.cases
      .flatMap((c) => (c.response as { rejected?: { reason: string }[] }).rejected ?? [])
      .map((r) => r.reason);
    expect(new Set(reasons)).toEqual(
      new Set(["invalid", "unknown_reference", "forbidden", "id_taken", "duplicate_trx_id"]),
    );
  });
});
