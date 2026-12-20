import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { I18nProvider } from "@/lib/i18n/provider";
import { useTransactions } from "@/lib/api/hooks/useTransactions";
import RemitPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

function Probe() {
  useTransactions("f1", { month: "2026-11" });
  return null;
}

describe("remit page", () => {
  it("viewer never requests transactions", async () => {
    const txnCalls: string[] = [];
    server.use(
      http.get("*/api/proxy/v1/families/f1/transactions", ({ request }) => {
        txnCalls.push(request.url);
        return HttpResponse.json({ items: [], nextCursor: null });
      }),
      http.get("*/api/proxy/v1/families/f1/reports/remittances", () =>
        HttpResponse.json({
          months: [{ month: "2026-11", remittancePaisa: 4_000_000, expensePaisa: 3_560_000 }],
          latestMonthByCategory: [{ categoryId: "c1", nameBn: "বাজার", nameEn: "Groceries", totalPaisa: 1_680_000 }],
        }),
      ),
      http.get("*/api/proxy/v1/families/f1/accounts", () =>
        HttpResponse.json([{ id: "a1", name: "ক্যাশ", type: "cash", balancePaisa: 845_000 }]),
      ),
    );
    const family = { id: "f1", name: "রহিম পরিবার", role: "viewer" as const };
    const value: FamilyValue = {
      family,
      families: [family],
      role: "viewer",
      switchFamily: () => {},
      me: { id: "u9", name: "তানভীর" },
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
          <FamilyContext.Provider value={value}>
            <RemitPage />
            <Probe />
          </FamilyContext.Provider>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("৳ ৪০,০০০")).toBeInTheDocument();
    expect(screen.getByText("এর মধ্যে খরচ হয়েছে ৳ ৩৫,৬০০ (৮৯%)")).toBeInTheDocument();
    expect(screen.getByText("বাজার")).toBeInTheDocument();
    expect(await screen.findByText("৳ ৮,৪৫০")).toBeInTheDocument();
    expect(screen.getByText("ব্যক্তিগত খরচ এখানে দেখানো হয় না।")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "পরিবারকে কম্পন দিন" })).toBeInTheDocument();
    expect(txnCalls).toEqual([]);
  });
});
