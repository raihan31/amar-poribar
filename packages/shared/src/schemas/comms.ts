import { z } from "zod";
import { WsMessageSchema } from "../ws.js";

export const SendMessageSchema = z.object({
  id: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1)
    .refine((body) => Array.from(body).length <= 2_000, "A message can contain at most 2,000 characters")
    .refine((body) => !body.includes("\0"), "A message cannot contain a null character")
    .meta({ maxLength: 2_000 }),
});
export type SendMessage = z.infer<typeof SendMessageSchema>;

export const MessageSchema = WsMessageSchema;
export type Message = z.infer<typeof MessageSchema>;

export const MessageListQuerySchema = z.object({
  cursor: z.preprocess((value) => (value === "" ? undefined : value), z.uuid().optional()),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

export const MessagePageSchema = z.object({
  items: z.array(MessageSchema),
  nextCursor: z.uuid().nullable(),
});
export type MessagePage = z.infer<typeof MessagePageSchema>;
