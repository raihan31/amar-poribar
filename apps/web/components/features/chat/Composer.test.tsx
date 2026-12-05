import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./Composer";

describe("Composer", () => {
  it("mic becomes send when there is text; Enter sends trimmed text", async () => {
    const onSend = vi.fn();
    render(<Composer conversationId="c1" buzzTo="u2" onSend={onSend} />);
    expect(screen.getByRole("link", { name: "ভয়েস রেকর্ড" })).toHaveAttribute("href", "/voice-note?cid=c1");
    expect(screen.getByRole("link", { name: "কম্পন" })).toHaveAttribute("href", "/buzz?to=u2");
    expect(screen.queryByRole("button", { name: "পাঠান" })).toBeNull();

    const box = screen.getByRole("textbox", { name: "এখানে লিখুন…" });
    expect(box).toHaveAttribute("maxLength", "2000");
    await userEvent.type(box, "  ভাত খেয়েছ?  ");
    expect(screen.getByRole("button", { name: "পাঠান" })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("ভাত খেয়েছ?");
    expect(box).toHaveValue("");
  });

  it("typing is signalled at most every 3 seconds", async () => {
    const onTyping = vi.fn();
    render(<Composer conversationId="c1" onSend={() => {}} onTyping={onTyping} />);
    await userEvent.type(screen.getByRole("textbox"), "abcdef");
    expect(onTyping).toHaveBeenCalledTimes(1);
  });
});
