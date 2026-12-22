import {
  CreateShoppingItemSchema,
  CreateShoppingListSchema,
  ShoppingItemSchema,
  ShoppingListSchema,
  ShoppingListsResponseSchema,
  ShoppingToExpenseResponseSchema,
  ShoppingListWithItemsSchema,
  ShoppingSinceQuerySchema,
  UpdateShoppingItemSchema,
} from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { archiveShoppingList, listArchivedShoppingLists } from "../app/archive.js";
import { shoppingToExpense, type ToExpenseDeps } from "../app/to-expense.js";
import {
  addShoppingItem,
  createShoppingList,
  deleteShoppingItem,
  getShoppingList,
  listShoppingLists,
  updateShoppingItem,
} from "../app/lists.js";

const base = "/v1/families/:familyId/shopping-lists";
const familyParams = z.object({ familyId: z.uuid() });
const listParams = familyParams.extend({ listId: z.uuid() });
const itemParams = listParams.extend({ itemId: z.uuid() });

const listQuery = z.object({ archived: z.enum(["true", "false"]).optional() });

export function shoppingRoutes(app: FastifyInstance, deps: ToExpenseDeps): void {
  const auth = { preHandler: app.authenticate };
  app.get(
    base,
    {
      ...auth,
      schema: { params: familyParams, querystring: listQuery, response: { 200: ShoppingListsResponseSchema } },
    },
    async (req) => {
      const { familyId } = parseOr400(familyParams, req.params);
      const query = parseOr400(listQuery, req.query);
      if (query.archived === "true") return { items: await listArchivedShoppingLists(deps, familyId, req.user.sub) };
      return { items: await listShoppingLists(deps, familyId, req.user.sub) };
    },
  );
  app.post(
    base,
    {
      ...auth,
      schema: { params: familyParams, body: CreateShoppingListSchema, response: { 201: ShoppingListSchema } },
    },
    async (req, reply) => {
      const { familyId } = parseOr400(familyParams, req.params);
      const body = parseOr400(CreateShoppingListSchema, req.body);
      return reply.code(201).send(await createShoppingList(deps, familyId, req.user.sub, body));
    },
  );
  app.get(
    `${base}/:listId`,
    {
      ...auth,
      schema: {
        params: listParams,
        querystring: ShoppingSinceQuerySchema,
        response: { 200: ShoppingListWithItemsSchema },
      },
    },
    (req) => {
      const { familyId, listId } = parseOr400(listParams, req.params);
      const { since } = parseOr400(ShoppingSinceQuerySchema, req.query);
      return getShoppingList(deps, familyId, req.user.sub, listId, since);
    },
  );
  app.post(
    `${base}/:listId/items`,
    {
      ...auth,
      schema: {
        params: listParams,
        body: CreateShoppingItemSchema,
        response: { 200: ShoppingItemSchema, 201: ShoppingItemSchema },
      },
    },
    async (req, reply) => {
      const { familyId, listId } = parseOr400(listParams, req.params);
      const body = parseOr400(CreateShoppingItemSchema, req.body);
      const { item, created } = await addShoppingItem(deps, familyId, req.user.sub, listId, body);
      return reply.code(created ? 201 : 200).send(item);
    },
  );
  app.patch(
    `${base}/:listId/items/:itemId`,
    { ...auth, schema: { params: itemParams, body: UpdateShoppingItemSchema, response: { 200: ShoppingItemSchema } } },
    (req) => {
      const { familyId, listId, itemId } = parseOr400(itemParams, req.params);
      const body = parseOr400(UpdateShoppingItemSchema, req.body);
      return updateShoppingItem(deps, familyId, req.user.sub, listId, itemId, body);
    },
  );
  app.delete(
    `${base}/:listId/items/:itemId`,
    { ...auth, schema: { params: itemParams, response: { 204: z.null() } } },
    async (req, reply) => {
      const { familyId, listId, itemId } = parseOr400(itemParams, req.params);
      await deleteShoppingItem(deps, familyId, req.user.sub, listId, itemId);
      return reply.code(204).send();
    },
  );
  app.post(
    `${base}/:listId/to-expense`,
    { ...auth, schema: { params: listParams, response: { 200: ShoppingToExpenseResponseSchema } } },
    (req) => {
      const { familyId, listId } = parseOr400(listParams, req.params);
      return shoppingToExpense(deps, familyId, req.user.sub, listId);
    },
  );
  app.post(
    `${base}/:listId/archive`,
    { ...auth, schema: { params: listParams, response: { 200: ShoppingListSchema } } },
    (req) => {
      const { familyId, listId } = parseOr400(listParams, req.params);
      return archiveShoppingList(deps, familyId, req.user.sub, listId);
    },
  );
}
