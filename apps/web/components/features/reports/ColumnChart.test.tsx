import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/provider";
import { ColumnChart } from "./ColumnChart";

const points = [
  { month: "2026-06", totalPaisa: 0 },
  { month: "2026-07", totalPaisa: 1_000_000 },
  { month: "2026-08", totalPaisa: 500_000 },
  { month: "2026-11", totalPaisa: 2_000_000 },
];

function setup() {
  return render(
    <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
      <ColumnChart points={points} />
    </I18nProvider>,
  );
}

describe("ColumnChart", () => {
  it("heights scale to max and zero month is empty", () => {
    const { container } = setup();
    const bars = screen.getAllByTestId("rep-col");
    expect(bars.map((b) => b.style.height)).toEqual(["0%", "50%", "25%", "100%"]);
    expect(container.querySelectorAll('[data-empty="true"]')).toHaveLength(1);
    expect(screen.getAllByText("নভে").length).toBeGreaterThan(0);
  });

  it("has table alternative", () => {
    const { container } = setup();
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    const table = within(details as HTMLElement).getByRole("table", { hidden: true });
    expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(points.length + 1);
    expect(screen.getAllByText("প্রতি মাসের মোট খরচ").length).toBeGreaterThan(0);
  });
});
