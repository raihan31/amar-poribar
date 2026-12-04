/** Published by `lending.due-sweep` for an open dhar due in `daysBefore` days (T-LEND-03). `dueOn` is YYYY-MM-DD. */
export interface DharDueV1 {
  familyId: string;
  dharId: string;
  /** identity.users.id of the member who recorded the dhar; the only recipient. */
  createdBy: string;
  personName: string;
  remainingPaisa: number;
  dueOn: string;
  daysBefore: number;
}

declare module "../../platform/events/types.js" {
  interface EventMap {
    "lending.DharDue.v1": DharDueV1;
  }
}
