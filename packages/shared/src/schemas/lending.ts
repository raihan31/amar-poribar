import { z } from "zod";
import { MAX_AMOUNT_PAISA } from "../schemas.js";

/** Limits for dhar (informal lending) entries (FR-LEND-01, T-LEND-01). */
export const DHAR_PERSON_NAME_MAX = 60;
export const DHAR_NOTE_MAX = 200;

export const DharDirectionSchema = z.enum(["to_receive", "to_give"]);
export type DharDirection = z.infer<typeof DharDirectionSchema>;

/** Derived, never stored (T-LEND-02 adds `partly_paid`). */
export const DharStatusSchema = z.enum(["open", "partly_paid", "settled", "overdue"]);
export type DharStatus = z.infer<typeof DharStatusSchema>;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const PersonName = z.string().trim().min(1).max(DHAR_PERSON_NAME_MAX);
const Phone = z.string().trim().min(1).max(20);
const Amount = z.number().int().positive().max(MAX_AMOUNT_PAISA);
const Note = z.string().max(DHAR_NOTE_MAX);

export const DharSchema = z.object({
  id: z.uuid(),
  direction: DharDirectionSchema,
  personName: z.string(),
  personPhone: z.string().nullable(),
  amountPaisa: z.number().int(),
  paidPaisa: z.number().int(),
  remainingPaisa: z.number().int(),
  status: DharStatusSchema,
  date: IsoDate,
  dueDate: IsoDate.nullable(),
  note: z.string().nullable(),
  isPrivate: z.boolean(),
  createdBy: z.uuid(),
  settledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Dhar = z.infer<typeof DharSchema>;

export const DharListResponseSchema = z.object({ items: z.array(DharSchema) });
export type DharListResponse = z.infer<typeof DharListResponseSchema>;

export const DharListQuerySchema = z.object({
  direction: DharDirectionSchema.optional(),
  status: z.enum(["open", "settled", "overdue"]).optional(),
});
export type DharListQuery = z.infer<typeof DharListQuerySchema>;

/** `id` lets an offline client retry the same create (idempotent by id). */
export const CreateDharSchema = z.object({
  id: z.uuid().optional(),
  direction: DharDirectionSchema,
  personName: PersonName,
  personPhone: Phone.nullish(),
  amountPaisa: Amount,
  date: IsoDate,
  dueDate: IsoDate.nullish(),
  note: Note.nullish(),
  isPrivate: z.boolean().optional(),
});
export type CreateDhar = z.infer<typeof CreateDharSchema>;

export const UpdateDharSchema = z
  .object({
    direction: DharDirectionSchema,
    personName: PersonName,
    personPhone: Phone.nullable(),
    amountPaisa: Amount,
    date: IsoDate,
    dueDate: IsoDate.nullable(),
    note: Note.nullable(),
    isPrivate: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateDhar = z.infer<typeof UpdateDharSchema>;
