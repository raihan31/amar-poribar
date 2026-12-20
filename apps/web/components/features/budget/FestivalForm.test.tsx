import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { translate } from "@/lib/i18n/useT";
import { FestivalForm } from "./FestivalForm";

const t = (k: Parameters<typeof translate>[1], v?: Record<string, string>) => translate("bn", k, v);

describe("FestivalForm", () => {
  it("save is off until a total is given and the split matches", async () => {
    render(<FestivalForm familyId="f1" today="2026-06-15" onSaved={() => {}} />);
    const save = screen.getByRole("button", { name: t("fest.save") });
    expect(save).toHaveAttribute("aria-disabled", "true");
    await userEvent.type(screen.getByLabelText(t("fest.total")), "50000");
    expect(screen.getByText(t("fest.matched", { rest: "৳ ০" }))).toBeInTheDocument();
    expect(save).not.toHaveAttribute("aria-disabled");
    // Change the total after using a stepper: the split no longer adds up.
    await userEvent.click(screen.getByRole("button", { name: t("fest.inc", { label: "বাজার" }) }));
    await userEvent.type(screen.getByLabelText(t("fest.total")), "0");
    expect(screen.getByText(/মিলছে না/)).toBeInTheDocument();
    expect(save).toHaveAttribute("aria-disabled", "true");
  });

  it("posts the festival budget", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/proxy/v1/families/f1/festival-budgets", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ id: "fe1" }, { status: 201 });
      }),
    );
    const onSaved = vi.fn();
    render(<FestivalForm familyId="f1" today="2026-06-15" onSaved={onSaved} />);
    await userEvent.type(screen.getByLabelText(t("fest.total")), "50000");
    await userEvent.click(screen.getByRole("button", { name: t("fest.save") }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(body).toEqual({ name: "ঈদুল আযহা", startsOn: "2026-06-15", endsOn: "2026-06-15", limitPaisa: 5_000_000 });
  });
});
