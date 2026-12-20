import { EventBus } from "../../src/platform/events/bus.js";
import { drainOnce } from "../../src/platform/events/drain.js";
import { buildApp } from "../../src/app.js";
import type { AiClient } from "../../src/modules/ai/index.js";
import type { Db, Sql } from "../../src/platform/db.js";
import { createJobs } from "../../src/platform/jobs/jobs.js";
import type { PrivacyHooks } from "../../src/platform/privacy-hooks.js";
import type { ObjectStorage } from "../../src/platform/storage/storage.js";
import { LocalFanout } from "../../src/platform/realtime/fanout.js";
import type { GatewayProvider, PaymentGateway } from "../../src/modules/billing/infra/payment-gateway.js";
import { testConfig } from "./config.js";
import { MemoryMailer } from "../../src/platform/mailer.js";
import { MemoryPush } from "../../src/platform/ports/fakes/memory-push.js";
import { MemorySms } from "../../src/platform/ports/fakes/memory-sms.js";
import {
  DbLimiter,
  MemoryLimiter,
  type HitManyResult,
  type HitResult,
  type Limiter,
} from "../../src/platform/rate-limit/limiter.js";
import type { RateRule } from "../../src/platform/rate-limit/limits.js";

export const FIXED_NOW = new Date("2026-01-15T06:00:00.000Z");

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

/**
 * In-memory limiter whose clock jumps 13 minutes for every OTP request, so helpers such as `login` can sign the
 * same number in repeatedly without meeting the 60 second gap or the hourly cap (never more than 5 per hour).
 * Tests of the OTP limits themselves pass `realOtpLimits`.
 */
class SteppingLimiter implements Limiter {
  private offsetMs = 0;
  private readonly inner = new MemoryLimiter(() => Date.now() + this.offsetMs);

  hit(key: string, rule: RateRule): Promise<HitResult> {
    if (key.startsWith("otp:hour:")) this.offsetMs += 13 * 60_000;
    return this.inner.hit(key, rule);
  }

  hitMany(key: string, rules: readonly RateRule[]): Promise<HitManyResult> {
    return this.inner.hitMany(key, rules);
  }
}

export interface BuildTestAppOptions {
  db: Db;
  sql: Sql;
  /** Use the PostgreSQL-backed limiter instead of the in-memory one. */
  dbLimiter?: boolean;
  /** Keep the real OTP windows (the default limiter skips ahead between OTP requests; see `SteppingLimiter`). */
  realOtpLimits?: boolean;
  clock?: () => Date;
  /** Stand-in for the Claude client (see `modules/ai/infra/fake-claude.ts`); absent means AI is unavailable. */
  anthropic?: AiClient;
  /** Object storage (default: in memory); pass an S3 adapter for MinIO tests. */
  storage?: ObjectStorage;
  /** Privacy hook registry pre-filled with stub hooks. */
  privacyHooks?: PrivacyHooks;
  /** Payment gateways per provider (default: fresh fakes with the dev secret). */
  gatewayFor?: (p: GatewayProvider) => PaymentGateway;
}

/** The full app wired with fakes: memory SMS/push, memory limiter, fixed clock. */
export async function buildTestApp(opts: BuildTestAppOptions) {
  const fakes = {
    sms: new MemorySms(),
    push: new MemoryPush(),
    mailer: new MemoryMailer(),
    limiter: (opts.dbLimiter
      ? new DbLimiter(opts.sql)
      : opts.realOtpLimits
        ? new MemoryLimiter()
        : new SteppingLimiter()) as Limiter,
    clock: opts.clock ?? (() => FIXED_NOW),
  };
  const bus = new EventBus();
  const jobs = createJobs({ inline: true });
  const app = await buildApp({
    config: opts.gatewayFor
      ? ({ ...testConfig(), billing: { gatewayFor: opts.gatewayFor } } as unknown as ReturnType<typeof testConfig>)
      : testConfig(),
    db: opts.db,
    deps: {
      sql: opts.sql,
      ports: { sms: fakes.sms, push: fakes.push, mailer: fakes.mailer },
      limiter: fakes.limiter,
      jobs,
      fanout: new LocalFanout(),
      clock: fakes.clock,
      bus,
      ...(opts.anthropic ? { anthropic: opts.anthropic } : {}),
      ...(opts.storage ? { storage: opts.storage } : {}),
      ...(opts.privacyHooks ? { privacyHooks: opts.privacyHooks } : {}),
    },
  });
  await app.ready();

  /** OTP flow: request a code (read from the dev response or the fake SMS) and verify it. */
  async function login(phone: string): Promise<Tokens> {
    const req = await app.inject({ method: "POST", url: "/v1/auth/otp/request", payload: { phone } });
    if (req.statusCode !== 200) throw new Error(`otp request failed: ${req.statusCode} ${req.body}`);
    const code = req.json<{ devCode?: string }>().devCode ?? /\d{6}/.exec(fakes.sms.last()?.text ?? "")?.[0];
    if (!code) throw new Error("no OTP code available");
    const res = await app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { phone, code } });
    if (res.statusCode !== 200) throw new Error(`otp verify failed: ${res.statusCode} ${res.body}`);
    return res.json<Tokens>();
  }

  /** Authorization headers for a logged-in user. */
  const as = (user: Tokens) => ({ authorization: `Bearer ${user.accessToken}` });

  /** Deliver pending outbox events to their handlers (the app has no background loop in tests). */
  const drain = () => drainOnce(opts.db, bus);

  return { app, db: opts.db, fakes, jobs, drain, login, as, close: () => app.close() };
}

export type TestApp = Awaited<ReturnType<typeof buildTestApp>>;
