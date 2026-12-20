import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { renderInvoicePdf, maskReference } from "./invoice-pdf.js";

const input = {
  familyName: "রহমান পরিবার",
  number: "APB-2026-000012",
  planName: "Plus",
  periodStart: new Date("2026-11-30T18:00:00Z"),
  periodEnd: new Date("2026-12-31T18:00:00Z"),
  amountPaisa: 29900,
  provider: "bKash",
  providerRef: "TXN1234567890",
};

async function textOf(buf: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  return (await extractText(pdf, { mergePages: true })).text;
}

describe("invoice pdf", () => {
  it('renders non-empty pdf with Bangla glyphs (pdf text extraction contains "৳")', async () => {
    const buf = await renderInvoicePdf(input);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(2000);
    expect(await textOf(buf)).toContain("৳");
  });

  it("amount matches invoice", async () => {
    const text = await textOf(await renderInvoicePdf(input));
    expect(text).toContain("২৯৯");
    expect(text).toContain("APB-2026-000012");
    expect(text).not.toContain("TXN1234567890");
    expect(maskReference("TXN1234567890")).toMatch(/7890$/);
  });
});
