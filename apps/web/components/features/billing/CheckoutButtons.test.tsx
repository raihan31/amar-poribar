import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { I18nProvider } from "@/lib/i18n/provider";
import { CheckoutButtons } from "./CheckoutButtons";

function setup(isOwner: boolean, redirect = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
        <CheckoutButtons familyId="f1" planId="plus" isOwner={isOwner} redirect={redirect} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return redirect;
}

describe("CheckoutButtons", () => {
  it("redirects to checkoutUrl", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/proxy/v1/families/f1/subscription/checkout", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ checkoutUrl: "https://pay.example/c/1" });
      }),
    );
    const redirect = setup(true);
    await userEvent.click(screen.getByRole("button", { name: "বিকাশ দিয়ে দিন" }));
    await waitFor(() => expect(redirect).toHaveBeenCalledWith("https://pay.example/c/1"));
    expect(body).toEqual({ plan: "plus", provider: "bkash" });
  });

  it("disabled for non-owner", () => {
    setup(false);
    expect(screen.getByRole("button", { name: "বিকাশ দিয়ে দিন" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "নগদ দিয়ে দিন" })).toBeDisabled();
  });
});
