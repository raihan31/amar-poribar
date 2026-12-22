import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/mocks/server";
import { translate } from "@/lib/i18n/useT";
import { TemplateForm } from "./TemplateForm";

const t = (k: Parameters<typeof translate>[1]) => translate("bn", k);

async function fill(day: string) {
  await userEvent.type(screen.getByLabelText(t("rec.fName")), "বাসা ভাড়া");
  await userEvent.type(screen.getByLabelText(t("rec.fAmount")), "12000");
  await userEvent.type(screen.getByLabelText(t("rec.fDay")), day);
}

describe("TemplateForm", () => {
  it("day 31 rejected", async () => {
    const post = vi.fn();
    server.use(
      http.post("*/api/proxy/v1/families/f1/recurring", () => {
        post();
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    render(<TemplateForm familyId="f1" categories={[]} accounts={[]} today="2026-06-01" onSaved={() => {}} />);
    await fill("31");
    await userEvent.click(screen.getByRole("button", { name: t("rec.save") }));
    expect(screen.getAllByText(t("rec.dayError")).length).toBeGreaterThan(0);
    expect(post).not.toHaveBeenCalled();
  });

  it("a valid day is posted", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/proxy/v1/families/f1/recurring", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ id: "r1" }, { status: 201 });
      }),
    );
    const onSaved = vi.fn();
    render(<TemplateForm familyId="f1" categories={[]} accounts={[]} today="2026-06-01" onSaved={onSaved} />);
    await fill("5");
    await userEvent.click(screen.getByRole("button", { name: t("rec.save") }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(body).toMatchObject({ name: "বাসা ভাড়া", amountPaisa: 1_200_000, dayOfMonth: 5, remindDaysBefore: 2 });
  });
});
