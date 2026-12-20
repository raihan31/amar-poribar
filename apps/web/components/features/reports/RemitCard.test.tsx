import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/provider";
import { RemitCard } from "./RemitCard";

describe("RemitCard", () => {
  it("percentage is rounded and in Bangla digits", () => {
    render(
      <I18nProvider initial={{ locale: "bn", numerals: "bn", simple: false }}>
        <RemitCard sentPaisa={4_000_000} spentPaisa={3_560_000} />
      </I18nProvider>,
    );
    expect(screen.getByText(/\(৮৯%\)/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "89");
  });
});
