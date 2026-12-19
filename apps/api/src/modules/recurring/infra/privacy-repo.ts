import { eq } from "drizzle-orm";
import { DELETED_USER_ID } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { recurringTemplates } from "../schema.js";

/** Erase contract, recurring row (T-PRIV-04): templates stay, `created_by` becomes the deleted-user id. */
export async function eraseRecurringRows(db: Db, userId: string): Promise<EraseReport> {
  const rows = await db
    .update(recurringTemplates)
    .set({ createdBy: DELETED_USER_ID })
    .where(eq(recurringTemplates.createdBy, userId))
    .returning({ id: recurringTemplates.id });
  return { deleted: {}, anonymised: { templates: rows.length }, kept: { templates: rows.length } };
}
