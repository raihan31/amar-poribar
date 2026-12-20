import { z } from "zod";
import { defineJob } from "../../platform/jobs/define.js";
import type { Webhooks } from "./app/webhooks.js";

export const jobs: readonly never[] = [];

/** `billing.reconcile-payments`, every 10 minutes: settles paid payments whose webhook was lost. Idempotent. */
export function reconcilePaymentsJob(deps: { webhooks: Webhooks }) {
  return defineJob({
    name: "billing.reconcile-payments",
    schema: z.object({}).passthrough(),
    cron: "*/10 * * * *",
    cronData: {},
    handler: async () => {
      await deps.webhooks.reconcile();
    },
  });
}
