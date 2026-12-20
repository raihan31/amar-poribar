import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "@/mocks/server";
import { FamilyContext, type FamilyValue } from "@/components/shell/useFamily";
import RecurringPage from "./page";

const tpl = {
  id: "r1",
  name: "বাসা ভাড়া",
  amountPaisa: 1_200_000,
  categoryId: null,
  accountId: "a1",
  dayOfMonth: 5,
  startsOn: "2026-01-01",
  endsOn: null,
  remindDaysBefore: 2,
};

describe("recurring page", () => {
  it("renders the draft and the template list from fixtures", async () => {
    server.use(
      http.get("*/api/proxy/v1/families/f1/recurring/drafts", () =>
        HttpResponse.json({ month: "2026-06", drafts: [{ ...tpl, dueOn: "2026-06-05" }] }),
      ),
      http.get("*/api/proxy/v1/families/f1/recurring", () => HttpResponse.json([tpl])),
      http.get("*/api/proxy/v1/families/f1/accounts", () =>
        HttpResponse.json([{ id: "a1", name: "ক্যাশ", type: "cash" }]),
      ),
      http.get("*/api/proxy/v1/families/f1/categories", () => HttpResponse.json([])),
    );
    const family = { id: "f1", name: "রহিম পরিবার", role: "owner" as const };
    const value: FamilyValue = {
      family,
      families: [family],
      role: "owner",
      switchFamily: () => {},
      me: { id: "u1" },
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <FamilyContext.Provider value={value}>
          <RecurringPage />
        </FamilyContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("বাসা ভাড়া ৳ ১২,০০০ দেওয়া হয়েছে?")).toBeInTheDocument();
    expect(await screen.findByText("আজ ৫ তারিখ · ক্যাশ থেকে")).toBeInTheDocument();
    expect(screen.getByText("বাসা ভাড়া · প্রতি মাসের ৫ তারিখ · ৳ ১২,০০০")).toBeInTheDocument();
    expect(screen.getByText("২ দিন আগে মনে করান")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "নতুন নিয়মিত খরচ" })).toBeInTheDocument();
  });
});
