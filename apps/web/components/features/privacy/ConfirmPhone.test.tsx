import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { translate } from "@/lib/i18n/useT";
import { ConfirmPhone } from "./ConfirmPhone";

const submit = translate("bn", "del.submit");

describe("ConfirmPhone", () => {
  it("button enabled only on matching last 3 digits", async () => {
    const onConfirm = vi.fn();
    render(<ConfirmPhone phone="+8801712345678" onConfirm={onConfirm} />);
    const btn = screen.getByRole("button", { name: submit });
    expect(btn).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("textbox")).toHaveLength(3);
    await userEvent.type(screen.getAllByRole("textbox")[0]!, "679");
    expect(btn).toHaveAttribute("aria-disabled", "true");
    await userEvent.clear(screen.getAllByRole("textbox")[2]!);
    await userEvent.type(screen.getAllByRole("textbox")[2]!, "8");
    expect(btn).not.toHaveAttribute("aria-disabled");
    await userEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledWith("678");
  });

  it("stays disabled when told so even with matching digits", async () => {
    render(<ConfirmPhone phone="01712345678" disabled onConfirm={() => {}} />);
    await userEvent.type(screen.getAllByRole("textbox")[0]!, "678");
    expect(screen.getByRole("button", { name: submit })).toHaveAttribute("aria-disabled", "true");
  });
});
