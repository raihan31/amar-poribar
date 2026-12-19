import { describe, expect, it } from "vitest";
import { buildTestApp } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { createFakeClaude } from "./infra/fake-claude.js";

const line = (description: string, amountTaka: number, categoryKey: string | null) => ({
  description,
  amountTaka,
  categoryKey,
});
const OUTPUT = {
  drafts: [
    {
      type: "expense",
      amountTaka: 600,
      feeTaka: 0,
      date: "2026-01-10",
      categoryKey: null,
      accountType: null,
      note: "Shwapno",
      counterparty: "Shwapno",
      confidence: 0.9,
    },
  ],
  lines: [line("rice", 300, null), line("soap", 200, null), line("bag", 100, null)],
};

async function run() {
  const fake = createFakeClaude([{ fingerprint: "Read this receipt", output: OUTPUT }]);
  return { fake };
}

describe("receipt split (db)", () => {
  it("receipt response includes split", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { fake } = await run();
      const t = await buildTestApp({ db, sql, anthropic: fake.client });
      const owner = await t.login("01711111111");
      const fam = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "F" },
      });
      const familyId = fam.json<{ id: string }>().id;
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/ai/receipt`,
        headers: t.as(owner),
        payload: { imageBase64: "A".repeat(200), mediaType: "image/png" },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ usedAi: boolean; split: { totalPaisa: number; lines: unknown[] } }>();
      expect(body.usedAi).toBe(true);
      expect(body.split.totalPaisa).toBe(60000);
      expect(body.split.lines).toHaveLength(3);
      await t.close();
    });
  });

  it("AC-36 flow: receipt → split request → three children sum to total", async () => {
    await withTestDb(async ({ db, sql }) => {
      const { fake } = await run();
      const t = await buildTestApp({ db, sql, anthropic: fake.client });
      const owner = await t.login("01711111111");
      const fam = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "F" },
      });
      const familyId = fam.json<{ id: string }>().id;
      const receipt = (
        await t.app.inject({
          method: "POST",
          url: `/v1/families/${familyId}/ai/receipt`,
          headers: t.as(owner),
          payload: { imageBase64: "A".repeat(200), mediaType: "image/png" },
        })
      ).json<{
        drafts: { amountPaisa: number; occurredAt: string }[];
        split: { lines: { note: string; amountPaisa: number }[] };
      }>();
      const cats = (
        await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
      ).json<{ id: string; kind: string }[]>();
      const accs = (
        await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/accounts`, headers: t.as(owner) })
      ).json<{ id: string }[]>();
      const expense = cats.filter((c) => c.kind === "expense");
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/transactions/split`,
        headers: t.as(owner),
        payload: {
          occurredAt: receipt.drafts[0]!.occurredAt,
          accountId: accs[0]!.id,
          source: "receipt",
          lines: receipt.split.lines.map((l, i) => ({
            categoryId: expense[i]!.id,
            amountPaisa: l.amountPaisa,
            note: l.note,
          })),
        },
      });
      expect(res.statusCode).toBe(201);
      const g = res.json<{ children: { amountPaisa: number }[] }>();
      expect(g.children).toHaveLength(3);
      expect(g.children.reduce((s, c) => s + c.amountPaisa, 0)).toBe(receipt.drafts[0]!.amountPaisa);
      await t.close();
    });
  });
});
