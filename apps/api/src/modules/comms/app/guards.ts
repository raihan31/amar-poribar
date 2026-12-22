import { HttpError } from "../../../platform/errors.js";
import { SUSPENDED_MESSAGE_BN, SUSPENDED_MESSAGE_EN, type FamiliesFacade } from "../../families/index.js";

export type AssertFamilyWritable = (familyId: string) => Promise<void>;

export function createCommsGuard(families: Pick<FamiliesFacade, "isSuspended">): AssertFamilyWritable {
  return async function assertFamilyWritable(familyId) {
    if (await families.isSuspended(familyId)) {
      throw new HttpError(423, "family_suspended", SUSPENDED_MESSAGE_BN, { message_en: SUSPENDED_MESSAGE_EN });
    }
  };
}
