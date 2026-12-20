import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import { I18nProvider } from "@/lib/i18n/provider";
import PlansPage from "./page";

let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));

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
const catalogue = [
  { id: "free", nameBn: "ফ্রি", nameEn: "Free", priceMonthPaisa: 0, priceYearPaisa: null, limits },
  {
    id: "plus",
    nameBn: "পরিবার প্লাস",
    nameEn: "Plus",
    priceMonthPaisa: 9900,
    priceYearPaisa: 99900,
    limits: { ...limits, membersMax: 8, aiEntriesMonth: 1000, historyMonths: null },
  },
  {
    id: "probashi",
    nameBn: "প্রবাসী",
    nameEn: "Probashi",
    priceMonthPaisa: 14900,
    priceYearPaisa: null,
    limits: { ...limits, membersMax: 8, remittancePlanner: true },
  },
];

function mount(role: "owner" | "member", usage = { used: 100, limit: 100, remaining: 0 }) {
  server.use(
    http.get("*/api/proxy/v1/plans", () => HttpResponse.json({ items: catalogue })),
    http.get("*/api/proxy/v1/families/f1/ai/usage", () => HttpResponse.json(usage)),
    http.get("*/api/proxy/v1/families/f1/subscription", () => HttpResponse.json({ planId: "free", state: "active" })),
    http.get("*/api/proxy/v1/families/f1/invoices", () => HttpResponse.json({ items: [] })),
  );
  const family = { id: "f1", name: "রহিম পরিবার", role };
  const value: FamilyValue = { family, families: [family], role, switchFamily: () => {}, me: { id: "u1" } };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
        <FamilyContext.Provider value={value}>
          <PlansPage />
        </FamilyContext.Provider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("plans page", () => {
  beforeEach(() => {
    search = "";
  });

  it("quota card shown when exhausted", async () => {
    mount("owner");
    expect(await screen.findByText("এ মাসের এআই শেষ। হাতে লিখে বা অফলাইন কথায় চলবে।")).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "ফ্রি" })).toHaveClass("plan-current");
  });

  it("no quota card with quota left; non-owner sees owner note", async () => {
    mount("member", { used: 5, limit: 100, remaining: 95 });
    expect(await screen.findByText("মালিক প্ল্যান বদলাতে পারেন।")).toBeInTheDocument();
    await screen.findByRole("region", { name: "ফ্রি" });
    expect(screen.queryByText(/এ মাসের এআই শেষ/)).toBeNull();
  });

  it("success return shows banner", async () => {
    search = "status=success";
    mount("owner", { used: 5, limit: 100, remaining: 95 });
    expect(await screen.findByText("প্ল্যান চালু হয়েছে")).toBeInTheDocument();
  });
});
