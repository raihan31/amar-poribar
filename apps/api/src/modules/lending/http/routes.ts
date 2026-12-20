import {
  CreateDharRepaymentSchema,
  CreateDharSchema,
  DharListQuerySchema,
  DharListResponseSchema,
  DharRepaymentResultSchema,
  DharSchema,
  UpdateDharSchema,
} from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { createRepayment, settleDhar } from "../app/repayments.js";
import { createDhar, deleteDhar, getDhar, listDhar, updateDhar, type DharDeps } from "../app/dhar.js";

const base = "/v1/families/:familyId/dhar";
const familyParams = z.object({ familyId: z.uuid() });
const dharParams = familyParams.extend({ dharId: z.uuid() });

export function lendingRoutes(app: FastifyInstance, deps: DharDeps): void {
  const auth = { preHandler: app.authenticate };
  app.get(
    base,
    {
      ...auth,
      schema: { params: familyParams, querystring: DharListQuerySchema, response: { 200: DharListResponseSchema } },
    },
    async (req) => {
      const { familyId } = parseOr400(familyParams, req.params);
      const query = parseOr400(DharListQuerySchema, req.query);
      return { items: await listDhar(deps, familyId, req.user.sub, query) };
    },
  );
  app.post(
    base,
    {
      ...auth,
      schema: { params: familyParams, body: CreateDharSchema, response: { 200: DharSchema, 201: DharSchema } },
    },
    async (req, reply) => {
      const { familyId } = parseOr400(familyParams, req.params);
      const body = parseOr400(CreateDharSchema, req.body);
      const { dhar, created } = await createDhar(deps, familyId, req.user.sub, body);
      return reply.code(created ? 201 : 200).send(dhar);
    },
  );
  app.get(`${base}/:dharId`, { ...auth, schema: { params: dharParams, response: { 200: DharSchema } } }, (req) => {
    const { familyId, dharId } = parseOr400(dharParams, req.params);
    return getDhar(deps, familyId, req.user.sub, dharId);
  });
  app.patch(
    `${base}/:dharId`,
    { ...auth, schema: { params: dharParams, body: UpdateDharSchema, response: { 200: DharSchema } } },
    (req) => {
      const { familyId, dharId } = parseOr400(dharParams, req.params);
      const body = parseOr400(UpdateDharSchema, req.body);
      return updateDhar(deps, familyId, req.user.sub, dharId, body);
    },
  );
  app.delete(
    `${base}/:dharId`,
    { ...auth, schema: { params: dharParams, response: { 204: z.null() } } },
    async (req, reply) => {
      const { familyId, dharId } = parseOr400(dharParams, req.params);
      await deleteDhar(deps, familyId, req.user.sub, dharId);
      return reply.code(204).send();
    },
  );
  app.post(
    `${base}/:dharId/repayments`,
    {
      ...auth,
      schema: {
        params: dharParams,
        body: CreateDharRepaymentSchema,
        response: { 200: DharRepaymentResultSchema, 201: DharRepaymentResultSchema },
      },
    },
    async (req, reply) => {
      const { familyId, dharId } = parseOr400(dharParams, req.params);
      const body = parseOr400(CreateDharRepaymentSchema, req.body);
      const { result, created } = await createRepayment(deps, familyId, req.user.sub, dharId, body);
      return reply.code(created ? 201 : 200).send(result);
    },
  );
  app.post(
    `${base}/:dharId/settle`,
    { ...auth, schema: { params: dharParams, response: { 200: DharSchema } } },
    (req) => {
      const { familyId, dharId } = parseOr400(dharParams, req.params);
      return settleDhar(deps, familyId, req.user.sub, dharId);
    },
  );
}
