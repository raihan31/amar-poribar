import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCREENS } from "../e2e/visual/catalogue";

const srs = readFileSync(join(__dirname, "../../../docs/SRS.md"), "utf8");

/** First column of every row of the §5.1.3 table whose last column contains W (web). */
function webCodes(): string[] {
  const start = srs.indexOf("#### 5.1.3 Screen catalogue");
  const end = srs.indexOf("### 5.2 API", start);
  return srs
    .slice(start, end)
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .map((l) => l.split("|").map((c) => c.trim()))
    .filter((c) => c.length >= 5 && c[1] !== "Code" && !c[1]!.startsWith("---") && /\bW\b/.test(c[4]!))
    .map((c) => c[1]!);
}

describe("visual and conformance catalogue", () => {
  const codes = webCodes();

  it("reads the W rows of SRS 5.1.3", () => {
    expect(codes.length).toBeGreaterThanOrEqual(38);
    expect(codes).toContain("A1");
    expect(codes).not.toContain("C1");
    expect(codes).not.toContain("D2");
  });

  it("has exactly one entry per W screen, and nothing else", () => {
    expect(SCREENS.map((s) => s.code).sort()).toEqual([...codes].sort());
  });

  it("gives every entry a unique snapshot name", () => {
    const names = SCREENS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("runs a screen or names the task that delivers it", () => {
    for (const s of SCREENS) {
      if (s.route === null) expect(s.pending, `${s.code} has no route and no pending task`).toMatch(/T-WEB-\d+/);
      else expect(s.strings.length, `${s.code} needs required copy`).toBeGreaterThan(0);
    }
  });

  it("pins the copy the task names", () => {
    const by = (c: string) => SCREENS.find((s) => s.code === c)!;
    expect(by("A1").strings).toContain("আপনার মোবাইল নম্বর দিন");
    expect(by("A2").strings).toContain("আমি রাজি আছি");
    expect(by("B3").strings).toContain("বাজেট শেষ");
  });
});
