import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import {
  checkPasswordPolicy,
  dummyVerify,
  hashPassword,
  PASSWORD_PROBLEM_MESSAGE,
  verifyPassword,
} from "../domain/password.js";
import { appendAuditStandalone } from "./audit.js";
import { permissionsFor } from "../domain/permissions.js";
import { signStaffToken, verifyStaffToken } from "../domain/staff-token.js";
import { decryptSecret, encryptSecret, generateSecret, otpauthUri, stepAt, verifyTotp } from "../domain/totp.js";
import { createStaffRepo } from "../infra/staff-repo.js";

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
export const CHALLENGE_MINUTES = 5;
export const ABSOLUTE_SESSION_HOURS = 8;
export const INVITE_HOURS = 72;
export const IDLE_TIMEOUT_MINUTES = 30;
export const REFRESH_AFTER_MINUTES = 5;

export interface StaffAuthDeps {
  db: Db;
  clock: () => Date;
  jwtSecret: string;
  /** 32 raw bytes (AES-256-GCM). */
  totpKey: Buffer;
}

export interface RequestMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export type LoginResult =
  { challengeId: string; totpRequired: true } | { challengeId: string; totpSetupRequired: true; otpauthUri: string };

export interface StaffPrincipal {
  staffId: string;
  sessionId: string;
  role: string;
}

const invalidCredentials = () => new HttpError(401, "invalid_credentials", "Invalid email or password");
const invalidCode = () => new HttpError(401, "invalid_code", "Invalid or expired code");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms);

export function createStaffAuth(deps: StaffAuthDeps) {
  const { clock } = deps;
  const repo = createStaffRepo(deps.db);

  function accountLocked(until: Date, now: Date) {
    const retryAfterSeconds = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 1000));
    return new HttpError(
      423,
      "account_locked",
      "Account locked, try again later",
      { retryAfterSeconds },
      { "Retry-After": String(retryAfterSeconds) },
    );
  }

  const recordFailure = (staffId: string, now: Date) =>
    repo.recordFailure(staffId, addMs(now, LOCK_MINUTES * 60_000), MAX_FAILED_ATTEMPTS);
  /** Clears an expired lock so the next failure starts a new count. */
  const clearExpiredLock = (staffId: string, now: Date) => repo.clearExpiredLock(staffId, now);
  const findByEmail = (email: string) => repo.findByEmail(email);

  async function startChallenge(
    staff: { id: string; email: string; totpEnabled: boolean },
    now: Date,
  ): Promise<LoginResult> {
    const setup = !staff.totpEnabled;
    const challengeId = await repo.insertChallenge(staff.id, setup, addMs(now, CHALLENGE_MINUTES * 60_000));
    if (!setup) return { challengeId, totpRequired: true };
    const secret = generateSecret();
    await repo.setTotpSecret(staff.id, encryptSecret(deps.totpKey, secret));
    return { challengeId, totpSetupRequired: true, otpauthUri: otpauthUri(secret, staff.email) };
  }

  const audit = (at: Date, staffId: string, action: string, details: Record<string, unknown>) =>
    appendAuditStandalone(deps.db, { at, staffId, action, targetType: "staff", targetId: staffId, details });

  async function login(email: string, password: string): Promise<LoginResult> {
    const now = clock();
    const staff = await findByEmail(email);
    if (!staff || staff.disabledAt) {
      await dummyVerify(password);
      throw invalidCredentials();
    }
    if (staff.lockedUntil && staff.lockedUntil > now) throw accountLocked(staff.lockedUntil, now);
    if (staff.lockedUntil) await clearExpiredLock(staff.id, now);
    if (!(await verifyPassword(staff.passwordHash, password))) {
      await recordFailure(staff.id, now);
      await audit(now, staff.id, "staff.login_failed", { step: "password" });
      throw invalidCredentials();
    }
    return startChallenge(staff, now);
  }

  async function issueSession(
    staff: { id: string; role: string },
    now: Date,
    meta: RequestMeta,
  ): Promise<{ token: string; expiresAt: Date }> {
    const sid = randomUUID();
    await repo.insertSession({
      id: sid,
      staffId: staff.id,
      now,
      absoluteExpiresAt: addMs(now, ABSOLUTE_SESSION_HOURS * 3_600_000),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    });
    return signStaffToken(deps.jwtSecret, { sub: staff.id, sid, role: staff.role }, now.getTime());
  }

  async function verifyCode(
    challengeId: string,
    code: string,
    meta: RequestMeta,
  ): Promise<{ token: string; expiresAt: Date }> {
    const now = clock();
    const challenge = await repo.findOpenChallenge(challengeId, now);
    if (!challenge) throw invalidCode();
    const staff = await repo.findById(challenge.staffId);
    if (!staff || staff.disabledAt || !staff.totpSecretEnc) throw invalidCode();
    if (staff.lockedUntil && staff.lockedUntil > now) throw accountLocked(staff.lockedUntil, now);
    if (staff.lockedUntil) await clearExpiredLock(staff.id, now);

    const secret = decryptSecret(deps.totpKey, staff.totpSecretEnc);
    const result = verifyTotp(secret, code, now.getTime(), staff.lastTotpStep);
    if (!result.ok) {
      await recordFailure(staff.id, now);
      await audit(now, staff.id, "staff.login_failed", { step: "totp", reason: result.reason });
      if (result.reason === "replayed") throw new HttpError(401, "totp_replayed", "Code already used");
      throw invalidCode();
    }
    // The step guard makes a concurrent reuse of the same code fail for the second request.
    if (!(await repo.advanceTotp(staff.id, result.step, now)))
      throw new HttpError(401, "totp_replayed", "Code already used");
    if (!(await repo.consumeChallenge(challengeId, now))) throw invalidCode();
    const session = await issueSession(staff, now, meta);
    await audit(now, staff.id, "staff.login", {});
    return session;
  }

  async function acceptInvite(token: string, password: string): Promise<LoginResult> {
    const now = clock();
    const problem = checkPasswordPolicy(password);
    if (problem) throw new HttpError(400, "invalid_request", PASSWORD_PROBLEM_MESSAGE[problem], { reason: problem });
    const invite = await repo.findOpenInvite(sha256(token), now);
    if (!invite) throw new HttpError(404, "not_found", "Invite not found or expired");
    if (await findByEmail(invite.email))
      throw new HttpError(409, "duplicate", "A staff account with this email exists");
    if (!(await repo.takeInvite(invite.id, now))) throw new HttpError(404, "not_found", "Invite not found or expired");
    const staff = await repo.insertStaff({
      email: invite.email,
      name: invite.name || invite.email,
      role: invite.role,
      passwordHash: await hashPassword(password),
      createdBy: invite.createdBy,
      createdAt: now,
    });
    return startChallenge(staff, now);
  }

  /** Creates an invite and returns the one-time token (only its hash is stored). */
  async function createInvite(input: {
    email: string;
    name: string;
    role: "staff_owner" | "support" | "read_only";
    createdBy?: string | null;
    /** Defaults to `INVITE_HOURS`. */
    ttlHours?: number;
  }): Promise<{ token: string; expiresAt: Date; inviteId: string }> {
    const now = clock();
    if (await findByEmail(input.email)) throw new HttpError(409, "duplicate", "A staff account with this email exists");
    const token = randomBytes(32).toString("base64url");
    const expiresAt = addMs(now, (input.ttlHours ?? INVITE_HOURS) * 3_600_000);
    const inviteId = await repo.insertInvite({
      email: input.email,
      name: input.name,
      role: input.role,
      tokenHash: sha256(token),
      expiresAt,
      createdBy: input.createdBy ?? null,
    });
    return { token, expiresAt, inviteId };
  }

  /** Resolves a bearer token to a live session; null when invalid, revoked, expired or the staff is disabled. */
  async function authenticate(token: string): Promise<StaffPrincipal | null> {
    const now = clock();
    const claims = verifyStaffToken(deps.jwtSecret, token, now.getTime());
    if (!claims) return null;
    const row = await repo.findSession(claims.sid);
    if (!row || row.session.staffId !== claims.sub) return null;
    if (row.session.revokedAt || row.session.absoluteExpiresAt <= now || row.staff.disabledAt) return null;
    return { staffId: row.staff.id, sessionId: row.session.id, role: row.staff.role };
  }

  /**
   * Resolves a bearer token for a guarded request (T-ADM-03). Idle over 30 minutes or past the 8 hour limit is
   * `401 session_expired`; a request more than 5 minutes after the last one touches the session and returns a
   * fresh token for the `x-staff-token` header.
   */
  async function authenticateSession(token: string): Promise<(StaffPrincipal & { refreshedToken?: string }) | null> {
    const now = clock();
    const claims = verifyStaffToken(deps.jwtSecret, token, now.getTime(), { ignoreExp: true });
    if (!claims) return null;
    const row = await repo.findSession(claims.sid);
    if (!row || row.session.staffId !== claims.sub || row.session.revokedAt || row.staff.disabledAt) return null;
    const expired = () => new HttpError(401, "session_expired", "Session expired, sign in again");
    if (row.session.absoluteExpiresAt <= now) throw expired();
    const idleMs = now.getTime() - row.session.lastSeenAt.getTime();
    if (idleMs > IDLE_TIMEOUT_MINUTES * 60_000) throw expired();
    const principal = { staffId: row.staff.id, sessionId: row.session.id, role: row.staff.role };
    if (idleMs <= REFRESH_AFTER_MINUTES * 60_000) return principal;
    await repo.touchSession(row.session.id, now);
    const { token: refreshedToken } = signStaffToken(
      deps.jwtSecret,
      { sub: row.staff.id, sid: row.session.id, role: row.staff.role },
      now.getTime(),
    );
    return { ...principal, refreshedToken };
  }

  const logout = (sessionId: string) => repo.revokeSession(sessionId, clock());

  async function me(staffId: string) {
    const u = await repo.findById(staffId);
    if (!u) throw new HttpError(401, "unauthorized", "Missing or invalid token");
    return { id: u.id, name: u.name, email: u.email, role: u.role, permissions: permissionsFor(u.role) };
  }

  /** Clears the authenticator and ends the staff member's sessions; next login shows the setup QR again. */
  async function resetTotp(staffId: string): Promise<void> {
    if (!(await repo.resetTotp(staffId, clock()))) throw new HttpError(404, "not_found", "Staff member not found");
  }

  const unlock = (email: string) => repo.unlock(email);
  const revokeAllStaffSessions = () => repo.revokeAllSessions(clock());

  return {
    login,
    verifyCode,
    acceptInvite,
    createInvite,
    authenticate,
    authenticateSession,
    logout,
    me,
    resetTotp,
    unlock,
    revokeAllStaffSessions,
    currentStep: () => stepAt(clock().getTime()),
  };
}

export type StaffAuth = ReturnType<typeof createStaffAuth>;
