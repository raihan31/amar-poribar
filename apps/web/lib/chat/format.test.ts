import { makeFormatters } from "@/lib/i18n/format";
import { translate, type TKey, type TVars } from "@/lib/i18n/useT";
import { dividerLabel, duration, possessive, rowTime } from "./format";

const f = makeFormatters({ locale: "bn", numerals: "bn" });
const t = (k: TKey, v?: TVars) => translate("bn", k, v);
const NOW = Date.parse("2026-12-06T12:00:00Z"); // Sunday 18:00 in Dhaka

describe("chat format", () => {
  it("row time: clock today, yesterday, weekday this week, else date", () => {
    expect(rowTime("2026-12-06T12:05:00Z", "bn", f, t, NOW)).toBe("সন্ধ্যা ৬:০৫");
    expect(rowTime("2026-12-05T08:00:00Z", "bn", f, t, NOW)).toBe("গতকাল");
    expect(rowTime("2026-11-30T08:00:00Z", "bn", f, t, NOW)).toBe("সোমবার");
    expect(rowTime("2026-11-29T08:00:00Z", "bn", f, t, NOW)).not.toMatch(/বার$/);
  });

  it("day boundary follows Dhaka time", () => {
    // 19:30 UTC on the 5th is 01:30 on the 6th in Dhaka.
    expect(dividerLabel("2026-12-05T19:30:00Z", f, t, NOW)).toBe("আজ");
    expect(dividerLabel("2026-12-05T17:30:00Z", f, t, NOW)).toBe("গতকাল");
  });

  it("duration as m:ss in Bangla digits", () => {
    expect(duration(12_000, f.num)).toBe("০:১২");
    expect(duration(84_000, f.num)).toBe("১:২৪");
  });

  it("possessive names for media labels", () => {
    expect(possessive("দাদি", "bn")).toBe("দাদির");
    expect(possessive("আম্মু", "bn")).toBe("আম্মুর");
    expect(possessive("তানভীর", "bn")).toBe("তানভীরের");
    expect(possessive("Dadi", "en")).toBe("Dadi's");
    expect(possessive("Abbas", "en")).toBe("Abbas'");
  });
});
