import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/provider";
import type { Plan } from "@/lib/api/hooks/useBilling";
import { PlanCard } from "./PlanCard";

const limits = {
  membersMax: 3,
  aiEntriesMonth: 100,
  historyMonths: 6,
  receiptVision: false,
  ask: false,
  exportBeyondCsv: false,
  multiCurrency: false,
  remittancePlanner: false,
};
const free: Plan = { id: "free", nameBn: "ফ্রি", nameEn: "Free", priceMonthPaisa: 0, priceYearPaisa: null, limits };
const plus: Plan = {
  id: "plus",
  nameBn: "পরিবার প্লাস",
  nameEn: "Plus",
  priceMonthPaisa: 9900,
  priceYearPaisa: 99900,
  limits: { ...limits, membersMax: 8, aiEntriesMonth: 1000, historyMonths: null, receiptVision: true },
};
const wrap = (ui: React.ReactNode) =>
  render(<I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>{ui}</I18nProvider>);

describe("PlanCard", () => {
  it("current plan marked with word and border", () => {
    wrap(<PlanCard plan={free} current />);
    const card = screen.getByRole("region", { name: "ফ্রি" });
    expect(card).toHaveClass("plan-current");
    expect(screen.getByText("✓ এখন আছে")).toBeInTheDocument();
    expect(screen.getByText("১টি পরিবার, ৩ জন সদস্য")).toBeInTheDocument();
    expect(screen.getByText("মাসে ১০০টি এআই লেখা")).toBeInTheDocument();
    expect(screen.getByText("৬ মাসের হিসাব")).toBeInTheDocument();
  });

  it("other plan shows price and no current mark", () => {
    wrap(<PlanCard plan={plus} current={false} />);
    expect(screen.getByRole("region", { name: "পরিবার প্লাস" })).not.toHaveClass("plan-current");
    expect(screen.queryByText("✓ এখন আছে")).toBeNull();
    expect(screen.getByText(/৯৯/)).toBeInTheDocument();
    expect(screen.getByText("মাসে ১,০০০টি এআই লেখা")).toBeInTheDocument();
  });
});
