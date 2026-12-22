import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/Button";
import { translate } from "@/lib/i18n/useT";
import { defaultSplit, splitSum, SplitBars, stepSplit, type SplitPart } from "./SplitBars";

const shares = [
  { key: "a", label: "পশু", pct: 50 },
  { key: "b", label: "বাজার", pct: 25 },
  { key: "c", label: "কাপড়", pct: 16 },
  { key: "d", label: "দান", pct: 9 },
];

function Harness({ total, initial }: { total: number; initial?: SplitPart[] }) {
  const [parts, setParts] = useState(initial ?? defaultSplit(total, shares));
  return (
    <>
      <SplitBars total={total} parts={parts} onChange={setParts} />
      <Button disabled={splitSum(parts) !== total}>save</Button>
    </>
  );
}

describe("SplitBars", () => {
  it("total mismatch disables save", () => {
    const initial = defaultSplit(5_000_000, shares);
    render(<Harness total={6_000_000} initial={initial} />);
    expect(screen.getByText("মিলছে না · বাকি ৳ ১০,০০০")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save" })).toHaveAttribute("aria-disabled", "true");
  });

  it("matching total shows the matched word and enables save", () => {
    render(<Harness total={5_000_000} />);
    expect(screen.getByText(translate("bn", "fest.matched", { rest: "৳ ০" }))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save" })).not.toHaveAttribute("aria-disabled");
  });

  it("steppers keep sum", async () => {
    render(<Harness total={5_000_000} />);
    for (const label of ["পশু", "বাজার", "দান"]) {
      await userEvent.click(screen.getByRole("button", { name: translate("bn", "fest.inc", { label }) }));
      await userEvent.click(screen.getByRole("button", { name: translate("bn", "fest.dec", { label }) }));
    }
    await userEvent.click(screen.getByRole("button", { name: translate("bn", "fest.dec", { label: "দান" }) }));
    expect(screen.getByText(translate("bn", "fest.matched", { rest: "৳ ০" }))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save" })).not.toHaveAttribute("aria-disabled");
  });

  it("stepSplit never goes negative", () => {
    const parts = [
      { key: "a", label: "a", paisa: 0 },
      { key: "b", label: "b", paisa: 20_000 },
    ];
    expect(stepSplit(parts, 0, 1)).toBe(parts);
    expect(stepSplit(parts, 0, -1)).toBe(parts);
  });
});
