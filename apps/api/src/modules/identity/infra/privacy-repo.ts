import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { consents, devices, otpChallenges, sessions, smsDeliveries, users } from "../schema.js";

/**
 * Erase contract, identity row (T-PRIV-04): deletes sessions, devices, consents, OTP challenges and SMS receipts
 * of the phone; anonymises the `users` row (phone, name, locale) and keeps the id with `erased_at`.
 * An already erased user changes nothing (`newlyErased` false).
 */
export async function eraseIdentityRows(
  tx: Tx,
  userId: string,
  now: Date,
  phoneHash: (phone: string) => string,
): Promise<{ report: EraseReport; newlyErased: boolean }> {
  const [user] = await tx
    .select({ phone: users.phone, erasedAt: users.erasedAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return { report: { deleted: {}, anonymised: {}, kept: {} }, newlyErased: false };
  const newlyErased = user.erasedAt === null;
  let otp = 0;
  let smsRows = 0;
  if (newlyErased) {
    const ph = phoneHash(user.phone);
    otp = (await tx.delete(otpChallenges).where(eq(otpChallenges.phoneHash, ph)).returning({ id: otpChallenges.id }))
      .length;
    smsRows = (
      await tx.delete(smsDeliveries).where(eq(smsDeliveries.phoneHash, ph)).returning({ id: smsDeliveries.id })
    ).length;
  }
  const sessionRows = await tx.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
  const deviceRows = await tx.delete(devices).where(eq(devices.userId, userId)).returning({ id: devices.userId });
  const consentRows = await tx.delete(consents).where(eq(consents.userId, userId)).returning({ id: consents.id });
  if (newlyErased) {
    await tx
      .update(users)
      .set({
        phone: sql`'erased:' || ${users.id}::text`,
        name: null,
        locale: "bn",
        bnDigits: true,
        simpleMode: false,
        erasedAt: now,
        updatedAt: now,
      })
      .where(and(eq(users.id, userId), isNull(users.erasedAt)));
  }
  return {
    newlyErased,
    report: {
      deleted: {
        sessions: sessionRows.length,
        devices: deviceRows.length,
        consents: consentRows.length,
        otp_challenges: otp,
        sms_deliveries: smsRows,
      },
      anonymised: { users: newlyErased ? 1 : 0 },
      kept: { users: 1 },
    },
  };
}
