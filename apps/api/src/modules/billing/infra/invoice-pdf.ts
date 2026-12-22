import { readFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import { formatBDT } from "@amar-poribar/shared";

const FONT = readFileSync(new URL("./fonts/HindSiliguri-Regular.ttf", import.meta.url));

export interface InvoicePdfInput {
  familyName: string;
  number: string;
  planName: string;
  periodStart: Date;
  periodEnd: Date;
  amountPaisa: number;
  provider: string;
  providerRef: string | null;
}

/** Keeps the last 4 characters of a provider reference; the rest becomes bullets. */
export function maskReference(ref: string | null): string {
  if (!ref) return "—";
  return ref.length <= 4 ? ref : `${"•".repeat(Math.min(ref.length - 4, 8))}${ref.slice(-4)}`;
}

const BN_MONTHS = [
  "জানুয়ারি",
  "ফেব্রুয়ারি",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টেম্বর",
  "অক্টোবর",
  "নভেম্বর",
  "ডিসেম্বর",
];
const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const bn = (s: string) => s.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]!);

/** Dhaka calendar date in Bangla, e.g. "১ ডিসেম্বর ২০২৬". */
function bnDate(d: Date): string {
  const dhaka = new Date(d.getTime() + 6 * 3600_000);
  return bn(`${dhaka.getUTCDate()} ${BN_MONTHS[dhaka.getUTCMonth()]} ${dhaka.getUTCFullYear()}`);
}

/** Renders the one-page invoice (FR-BILL-06). Amount in ৳ with Bangla numerals. */
export function renderInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 56, info: { Title: `Invoice ${input.number}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.registerFont("Hind", FONT);
    doc.font("Hind");
    doc.fontSize(22).text("আমার পরিবার");
    doc.fontSize(12).fillColor("#555").text("ইনভয়েস / Invoice");
    doc.moveDown(1.5).fillColor("#000");
    const rows: [string, string][] = [
      ["ইনভয়েস নম্বর", input.number],
      ["পরিবার", input.familyName],
      ["প্ল্যান", input.planName],
      ["মেয়াদ", `${bnDate(input.periodStart)} – ${bnDate(input.periodEnd)}`],
      ["পরিমাণ", formatBDT(input.amountPaisa, { bnDigits: true })],
      ["পেমেন্ট মাধ্যম", input.provider],
      ["রেফারেন্স", maskReference(input.providerRef)],
    ];
    for (const [k, v] of rows) {
      const y = doc.y;
      doc.fontSize(11).fillColor("#555").text(k, 56, y, { width: 150 });
      doc.fontSize(13).fillColor("#000").text(v, 210, y, { width: 330 });
      doc.moveDown(0.8);
    }
    doc.end();
  });
}
