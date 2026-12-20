import { z } from "zod";
import { MAX_AMOUNT_PAISA, TransactionDraftSchema } from "../schemas.js";

/** Limits for shared shopping lists (FR-SHOP-01, T-SHOP-01). */
export const SHOPPING_LIST_NAME_MAX = 40;
export const SHOPPING_ITEM_NAME_MAX = 80;
export const SHOPPING_QTY_MAX = 30;
export const SHOPPING_MAX_ACTIVE_LISTS = 5;
export const DEFAULT_SHOPPING_LIST_NAME = "বাজার";

const ItemName = z.string().trim().min(1).max(SHOPPING_ITEM_NAME_MAX);
const QtyText = z.string().max(SHOPPING_QTY_MAX);
const Paisa = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const ShoppingItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  qtyText: z.string().nullable(),
  estPricePaisa: z.number().int().nullable(),
  addedBy: z.uuid(),
  checkedBy: z.uuid().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  position: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type ShoppingItem = z.infer<typeof ShoppingItemSchema>;

export const ShoppingListSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  archivedAt: z.iso.datetime().nullable(),
  createdBy: z.uuid(),
  createdAt: z.iso.datetime(),
});
export type ShoppingList = z.infer<typeof ShoppingListSchema>;

export const ShoppingListWithItemsSchema = ShoppingListSchema.extend({ items: z.array(ShoppingItemSchema) });
export type ShoppingListWithItems = z.infer<typeof ShoppingListWithItemsSchema>;

export const ShoppingListsResponseSchema = z.object({ items: z.array(ShoppingListSchema) });
export type ShoppingListsResponse = z.infer<typeof ShoppingListsResponseSchema>;

export const CreateShoppingListSchema = z.object({ name: z.string().trim().min(1).max(SHOPPING_LIST_NAME_MAX) });
export type CreateShoppingList = z.infer<typeof CreateShoppingListSchema>;

/** `id` lets an offline client retry the same create (idempotent by id). */
export const CreateShoppingItemSchema = z.object({
  id: z.uuid().optional(),
  name: ItemName,
  qtyText: QtyText.nullish(),
  estPricePaisa: Paisa.nullish(),
});
export type CreateShoppingItem = z.infer<typeof CreateShoppingItemSchema>;

export const UpdateShoppingItemSchema = z
  .object({
    name: ItemName,
    qtyText: QtyText.nullable(),
    estPricePaisa: Paisa.nullable(),
    checked: z.boolean(),
    position: z.number().int().min(0).max(1_000_000_000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });
export type UpdateShoppingItem = z.infer<typeof UpdateShoppingItemSchema>;

/** Archived lists kept per family (FR-SHOP-04, T-SHOP-03). */
export const SHOPPING_KEEP_ARCHIVED = 10;
export const SHOPPING_DRAFT_NOTE_MAX = 120;

/** Same fields as `TransactionDraftSchema`, except the amount may be 0 ("the app asks for the amount"). */
export const ShoppingExpenseDraftSchema = TransactionDraftSchema.extend({
  amountPaisa: z.number().int().min(0).max(MAX_AMOUNT_PAISA),
  categoryId: z.uuid().nullable(),
});
export type ShoppingExpenseDraft = z.infer<typeof ShoppingExpenseDraftSchema>;

export const ShoppingToExpenseResponseSchema = z.object({
  draft: ShoppingExpenseDraftSchema,
  itemIds: z.array(z.uuid()),
});
export type ShoppingToExpenseResponse = z.infer<typeof ShoppingToExpenseResponseSchema>;
