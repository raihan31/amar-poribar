import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "@/lib/api/hooks/useShopping";
import { ToExpenseButton, boughtTotal } from "./ToExpenseButton";

const it_ = (id: string, price: number | null, checked: boolean): ShoppingItem => ({
  id,
  name: id,
  qtyText: null,
  addedBy: "u",
  checkedAt: checked ? "2026-12-05T10:00:00Z" : null,
  checkedBy: checked ? "u" : null,
  estPricePaisa: price,
  position: 0,
  updatedAt: "2026-12-05T10:00:00Z",
});
const items = [it_("a", 35000, true), it_("b", 26000, true), it_("c", 280000, false), it_("d", null, true)];

describe("ToExpenseButton", () => {
  it("sums checked estimated prices", () => {
    expect(boughtTotal(items)).toBe(61000);
    const onPress = vi.fn();
    render(<ToExpenseButton items={items} onPress={onPress} />);
    const btn = screen.getByRole("button", { name: /বাজারে ৳ ৬১০ লিখুন/ });
    fireEvent.click(btn);
    expect(onPress).toHaveBeenCalled();
    expect(screen.getByText(/চাপ দিলে খরচের খসড়া হবে/)).toBeInTheDocument();
  });

  it("is disabled with nothing ticked", () => {
    render(<ToExpenseButton items={[it_("c", 100, false)]} onPress={vi.fn()} />);
    expect(screen.getByRole("button")).toBeDisabled();
  });
});
