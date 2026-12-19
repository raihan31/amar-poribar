import { z } from "zod";

/** Every staff family action carries a trimmed reason of 10 to 500 characters (FR-ADM-06). */
export const ActionReasonSchema = z.string().trim().min(10).max(500);

export const PlanActionSchema = z.object({
  planId: z.string().trim().min(1).max(40),
  interval: z.enum(["month", "year"]).optional(),
  reason: ActionReasonSchema,
});
export const QuotaActionSchema = z.object({
  extraEntries: z.number().int().min(1).max(1000),
  reason: ActionReasonSchema,
});
export const ReasonOnlyActionSchema = z.object({ reason: ActionReasonSchema });
/** Destructive actions also need the family name typed exactly (case-sensitive). */
export const DestructiveActionSchema = z.object({
  reason: ActionReasonSchema,
  confirmFamilyName: z.string().min(1).max(200),
});
export const TransferActionSchema = z.object({
  toUserId: z.uuid(),
  reason: ActionReasonSchema,
});

export type PlanActionInput = z.infer<typeof PlanActionSchema>;
export type QuotaActionInput = z.infer<typeof QuotaActionSchema>;
export type DestructiveActionInput = z.infer<typeof DestructiveActionSchema>;
export type TransferActionInput = z.infer<typeof TransferActionSchema>;
