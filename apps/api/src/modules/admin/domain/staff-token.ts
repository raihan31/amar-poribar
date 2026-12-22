import { createHmac, timingSafeEqual } from "node:crypto";

export const STAFF_AUDIENCE = "admin";
export const STAFF_ISSUER = "amar-poribar";
export const STAFF_TOKEN_TTL_SECONDS = 30 * 60;

export interface StaffClaims {
  sub: string;
  sid: string;
  role: string;
  aud: typeof STAFF_AUDIENCE;
  iss: typeof STAFF_ISSUER;
  iat: number;
  exp: number;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** HS256 staff token signed with `STAFF_JWT_SECRET` (never the family `JWT_SECRET`). */
export function signStaffToken(
  secret: string,
  claims: { sub: string; sid: string; role: string },
  nowMs: number,
): { token: string; expiresAt: Date } {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + STAFF_TOKEN_TTL_SECONDS;
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ ...claims, aud: STAFF_AUDIENCE, iss: STAFF_ISSUER, iat, exp });
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return { token: `${head}.${body}.${sig}`, expiresAt: new Date(exp * 1000) };
}

/** Returns the claims, or null for a bad signature, wrong audience or issuer, or an expired token. */
export function verifyStaffToken(
  secret: string,
  token: string,
  nowMs: number,
  opts: { ignoreExp?: boolean } = {},
): StaffClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts as [string, string, string];
  const expected = createHmac("sha256", secret).update(`${head}.${body}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const header = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: string };
    if (header.alg !== "HS256") return null;
    const c = JSON.parse(Buffer.from(body, "base64url").toString()) as StaffClaims;
    if (c.aud !== STAFF_AUDIENCE || c.iss !== STAFF_ISSUER) return null;
    if (typeof c.sub !== "string" || typeof c.sid !== "string" || typeof c.role !== "string") return null;
    if (typeof c.exp !== "number") return null;
    if (!opts.ignoreExp && c.exp * 1000 <= nowMs) return null;
    return c;
  } catch {
    return null;
  }
}
