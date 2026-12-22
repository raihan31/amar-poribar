import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { translate } from "@/lib/i18n/useT";
import { OwnerBlocker } from "./OwnerBlocker";

const m = (userId: string, role: string) => ({ userId, role, name: userId, displayName: userId, phone: "0" });
const both = [m("u1", "owner"), m("u2", "admin")] as never;

describe("OwnerBlocker", () => {
  it("blocks while other members exist", async () => {
    const onTransfer = vi.fn().mockResolvedValue(undefined);
    render(<OwnerBlocker userRole="owner" familyName="রহিম পরিবার" members={both} onTransfer={onTransfer} />);
    expect(screen.getByRole("alert")).toHaveTextContent("রহিম পরিবার");
    await userEvent.click(screen.getByRole("button", { name: translate("bn", "fam.transfer") }));
    await userEvent.click(screen.getAllByRole("button", { name: translate("bn", "fam.transfer") }).at(-1)!);
    expect(onTransfer).toHaveBeenCalledWith("u2");
  });

  it("renders nothing for a sole owner or a non-owner", () => {
    const { container, rerender } = render(
      <OwnerBlocker userRole="owner" familyName="X" members={[m("u1", "owner")] as never} onTransfer={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<OwnerBlocker userRole="member" familyName="X" members={both} onTransfer={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
