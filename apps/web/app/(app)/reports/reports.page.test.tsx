import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { I18nProvider } from "@/lib/i18n/provider";
import ReportsPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

const summary = {
  month: "2026-11",
  incomePaisa: 6_500_000,
  expensePaisa: 4_250_000,
  previous: { month: "2026-10", incomePaisa: 0, expensePaisa: 3_930_000 },
  byCategory: [{ categoryId: "c1", name: "বাজার", totalPaisa: 1_680_000 }],
  byMember: [{ id: "u1", name: "আম্মু", totalPaisa: 900_000 }],
  byAccount: [{ id: "a1", name: "বিকাশ", totalPaisa: 700_000 }],
};

function setup() {
  server.use(
    http.get("*/api/proxy/v1/families/f1/reports/summary", () => HttpResponse.json(summary)),
    http.get("*/api/proxy/v1/families/f1/reports/trend", ({ request }) => {
      const n = Number(new URL(request.url).searchParams.get("months"));
      return HttpResponse.json({
        from: "2026-01",
        to: "2026-11",
        months: Array.from({ length: n }, (_, i) => ({
          month: `2026-${String(i + 1).padStart(2, "0")}`,
          incomePaisa: 0,
          expensePaisa: 100_000 * (i + 1),
        })),
        categories: [],
      });
    }),
  );
  const family = { id: "f1", name: "রহিম পরিবার", role: "owner" as const };
  const value: FamilyValue = { family, families: [family], role: "owner", switchFamily: () => {}, me: { id: "u1" } };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
        <FamilyContext.Provider value={value}>
          <ReportsPage />
        </FamilyContext.Provider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("reports page", () => {
  it("switching segment changes rows", async () => {
    setup();
    expect(await screen.findByText("বাজার")).toBeInTheDocument();
    expect(screen.getByText("গত মাসের চেয়ে ৳ ৩,২০০ বেশি খরচ")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "সদস্য" }));
    expect(screen.getByText("আম্মু")).toBeInTheDocument();
    expect(screen.queryByText("বাজার")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "অ্যাকাউন্ট" }));
    expect(screen.getByText("বিকাশ")).toBeInTheDocument();
  });

  it("trend switches between 6 and 12 months", async () => {
    setup();
    await screen.findByText("বাজার");
    expect(await screen.findAllByTestId("rep-col")).toHaveLength(6);
    await userEvent.click(screen.getByRole("radio", { name: "১২ মাস" }));
    expect(await screen.findAllByTestId("rep-col")).toHaveLength(12);
  });
});
