import type { Db } from "../../../platform/db.js";
import type { PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { privacyRepo } from "../infra/reminders.repo.js";

/** The user's own dhar rows and the repayments on them (FR-PRIV-03). */
export async function exportUserData(db: Db, userId: string) {
  const [rows, repayments] = await Promise.all([
    privacyRepo.listOwn(db, userId),
    privacyRepo.listOwnRepayments(db, userId),
  ]);
  return {
    dhar: rows.map((r) => ({
      id: r.id,
      familyId: r.familyId,
      direction: r.direction,
      personName: r.personName,
      personPhone: r.personPhone,
      amountPaisa: r.amountPaisa,
      date: r.date,
      dueDate: r.dueDate,
      note: r.note,
      isPrivate: r.isPrivate,
      settledAt: r.settledAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
    repayments: repayments.map((r) => ({
      id: r.id,
      dharId: r.dharId,
      amountPaisa: r.amountPaisa,
      paidOn: r.paidOn,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** Deletes the dhar rows the user created (private or not) and their repayments (FR-PRIV-04). */
export async function eraseUser(db: Db, userId: string) {
  return db.transaction((tx) => privacyRepo.eraseOwn(tx, userId));
}

export function registerLendingPrivacyHooks(deps: { db: Db }, hooks: PrivacyHooks): void {
  hooks.registerExportHook("lending", async (userId) => ({
    name: "lending",
    files: [
      {
        path: "lending/dhar.json",
        contentType: "application/json",
        body: JSON.stringify(await exportUserData(deps.db, userId), null, 2),
      },
    ],
  }));
  hooks.registerEraseHook("lending", async (userId) => {
    const c = await eraseUser(deps.db, userId);
    return { deleted: { dhar: c.dhar, repayments: c.repayments } };
  });
}
