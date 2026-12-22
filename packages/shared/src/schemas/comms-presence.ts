import { z } from "zod";

/** "Last seen" in words only, never an exact time (DEC-15, FR-PRES-01). */
export const LAST_SEEN_BUCKETS = [
  "now",
  "today_morning",
  "today_noon",
  "today_evening",
  "yesterday",
  "earlier",
] as const;
export type LastSeenBucket = (typeof LAST_SEEN_BUCKETS)[number];

/** One family member in `GET /v1/families/:familyId/presence` (T-COMM-12). */
export const PresenceItemSchema = z.object({
  userId: z.string().uuid(),
  /** False for a user who hides presence (FR-PRES-02). */
  online: z.boolean(),
  lastSeenBucket: z.enum(LAST_SEEN_BUCKETS),
  /** The member's quiet hours apply now: a buzz will not vibrate or sound (FR-NUDGE-06). */
  quietNow: z.boolean(),
});
export type PresenceItem = z.infer<typeof PresenceItemSchema>;

export const PresenceListSchema = z.object({ items: z.array(PresenceItemSchema) });
export type PresenceList = z.infer<typeof PresenceListSchema>;
