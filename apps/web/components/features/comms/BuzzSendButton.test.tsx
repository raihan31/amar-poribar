import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BuzzSendButton } from "./BuzzSendButton";

describe("BuzzSendButton", () => {
  it("label follows selected recipient", () => {
    const { rerender } = render(<BuzzSendButton recipients={["আম্মু"]} phrase="খেতে আসুন" onSend={() => {}} />);
    expect(screen.getByRole("button", { name: /আম্মুকে কম্পন পাঠান/ })).toBeInTheDocument();
    expect(screen.getByText('আম্মুর ফোনে "খেতে আসুন" লেখা দেখাবে এবং ফোন কাঁপবে।')).toBeInTheDocument();

    rerender(<BuzzSendButton recipients={["তানভীর"]} phrase="বাড়ি আসুন" onSend={() => {}} />);
    expect(screen.getByRole("button", { name: /তানভীরকে কম্পন পাঠান/ })).toBeInTheDocument();
    expect(screen.getByText('তানভীরের ফোনে "বাড়ি আসুন" লেখা দেখাবে এবং ফোন কাঁপবে।')).toBeInTheDocument();

    rerender(<BuzzSendButton recipients={["আম্মু", "দাদি"]} phrase="খেতে আসুন" onSend={() => {}} />);
    expect(screen.getByRole("button", { name: /২ জনকে কম্পন পাঠান/ })).toBeInTheDocument();
  });

  it("is disabled until someone is chosen", async () => {
    const onSend = vi.fn();
    render(<BuzzSendButton recipients={[]} phrase="খেতে আসুন" onSend={onSend} />);
    const button = screen.getByRole("button", { name: /কাকে পাঠাবেন, বাছাই করুন/ });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("is 72 px tall", () => {
    render(<BuzzSendButton recipients={["আম্মু"]} phrase="খেতে আসুন" onSend={() => {}} />);
    expect(screen.getByRole("button")).toHaveStyle({ minHeight: "72px" });
  });
});
