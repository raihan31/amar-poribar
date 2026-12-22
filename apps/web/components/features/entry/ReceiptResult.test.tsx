import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReceiptResponse } from "@amar-poribar/shared";
import { I18nProvider } from "@/lib/i18n/provider";
import { server } from "@/mocks/server";
import type { Account, Category } from "@/lib/types";
import { ReceiptResult } from "./ReceiptResult";

const F = "*/api/proxy/v1/families/f1";
const cats: Category[] = [
  { id: "c1", key: "bazar", kind: "expense", nameBn: "বাজার", nameEn: "Groceries", icon: null },
  { id: "c2", key: "medicine", kind: "expense", nameBn: "ওষুধ", nameEn: "Medicine", icon: null },
  { id: "c3", key: "other", kind: "expense", nameBn: "অন্যান্য", nameEn: "Other", icon: null },
];
const accts = [{ id: "a1", name: "ক্যাশ", type: "cash" }] as unknown as Account[];
const draft = (note: string, amountPaisa: number) => ({
  type: "expense" as const,
  amountPaisa,
  feePaisa: 0,
  occurredAt: "2026-11-10T08:32:00.000Z",
  categoryKey: null,
  accountType: null,
  note,
  counterparty: null,
  trxId: null,
  source: "receipt" as const,
  confidence: 0.8,
});
const response: ReceiptResponse = {
  drafts: [draft("চাল", 32_000), draft("ডাল", 15_000), draft("নাপা", 23_000)],
  usedAi: true,
  split: {
    totalPaisa: 85_000,
    lines: [
      { note: "চাল, ডাল, তেল", amountPaisa: 62_000, categoryKey: "bazar" },
      { note: "নাপা", amountPaisa: 23_000, categoryKey: "medicine" },
    ],
  },
};

let splitBody: { lines: { amountPaisa: number }[] } | null;
let attachCalls: string[];

beforeEach(() => {
  splitBody = null;
  attachCalls = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x" }));
  server.use(
    http.post(`${F}/transactions/split`, async ({ request }) => {
      splitBody = (await request.json()) as typeof splitBody;
      return HttpResponse.json(
        { groupId: "g1", totalPaisa: 85_000, children: [{ id: "t1" }, { id: "t2" }] },
        { status: 201 },
      );
    }),
    http.post(`${F}/transactions/t1/attachment`, () => {
      attachCalls.push("presign");
      return HttpResponse.json({
        uploadUrl: "https://s3.test/put/k",
        headers: { "content-type": "image/jpeg" },
        key: "receipts/f1/t1/k.jpg",
      });
    }),
    http.put("https://s3.test/put/k", () => {
      attachCalls.push("put");
      return new HttpResponse(null, { status: 200 });
    }),
    http.post(`${F}/transactions/t1/attachment/confirm`, () => {
      attachCalls.push("confirm");
      return HttpResponse.json({});
    }),
  );
});

function setup(onSaved = vi.fn()) {
  render(
    <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
      <ReceiptResult
        familyId="f1"
        response={response}
        image={new Blob([new Uint8Array(100)], { type: "image/jpeg" })}
        categories={cats}
        accounts={accts}
        onSaved={onSaved}
        onDiscard={vi.fn()}
      />
    </I18nProvider>,
  );
  return { onSaved };
}

describe("ReceiptResult", () => {
  it("children sum equals total", async () => {
    const { onSaved } = setup();
    expect(screen.getByText("দুই খাতে ভাগ হয়েছে")).toBeInTheDocument();
    expect(screen.getByTestId("split-total")).toHaveTextContent("৮৫০");
    await userEvent.click(screen.getByRole("button", { name: /দুটোই রাখুন/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(splitBody!.lines).toHaveLength(2);
    expect(splitBody!.lines.reduce((s, l) => s + l.amountPaisa, 0)).toBe(85_000);
    expect(attachCalls).toEqual([]);
  });

  it("keep photo toggles attachment upload", async () => {
    const { onSaved } = setup();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /দুটোই রাখুন/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(attachCalls).toEqual(["presign", "put", "confirm"]);
  });
});
