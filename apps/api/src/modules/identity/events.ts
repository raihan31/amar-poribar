import { z } from "zod";

export const UserErasedSchema = z.object({
  userId: z.uuid(),
  erasedAt: z.iso.datetime({ offset: true }).optional(),
  requestId: z.uuid().optional(),
});
export type UserErasedPayload = z.infer<typeof UserErasedSchema>;

declare module "../../platform/events/types.js" {
  interface EventMap {
    "identity.UserErased.v1": UserErasedPayload;
  }
}
