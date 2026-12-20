const BN = "০১২৩৪৫৬৭৮৯";
const WORDS: Record<string, number> = {
  এক: 1,
  দুই: 2,
  দুটি: 2,
  তিন: 3,
  চার: 4,
  পাঁচ: 5,
  ছয়: 6,
  সাত: 7,
  আট: 8,
  নয়: 9,
  দশ: 10,
};

export interface ParsedItem {
  name: string;
  qtyText: string | null;
}

const toBn = (n: string): string => n.replace(/[0-9]/g, (d) => BN[Number(d)]!);
const isDigits = (w: string): boolean => /^[0-9০-৯]+(?:[.,][0-9০-৯]+)?$/.test(w);

/** A spoken or typed quantity word as Bangla digits, or null when the word is not a number. */
function numberOf(word: string): string | null {
  if (isDigits(word)) return toBn(word);
  const n = WORDS[word];
  return n === undefined ? null : toBn(String(n));
}

/**
 * "চাল দুই কেজি" -> { name: "চাল", qtyText: "২ কেজি" } (F5 voice add).
 * The first number word starts the quantity; text before it is the name. "২ কেজি চাল" also works.
 */
export function parseItem(text: string): ParsedItem {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const at = words.findIndex((w) => numberOf(w) !== null);
  if (at < 0) return { name: words.join(" "), qtyText: null };
  const qty = [numberOf(words[at]!)!, ...(at === 0 ? words.slice(1, 2) : words.slice(at + 1))];
  const name = at === 0 ? words.slice(2).join(" ") : words.slice(0, at).join(" ");
  if (name === "") return { name: words.join(" "), qtyText: null };
  return { name, qtyText: qty.join(" ") };
}
