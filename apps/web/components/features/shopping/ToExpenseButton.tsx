"use client";

import { Icon } from "@/components/ui/icons";
import type { ShoppingItem } from "@/lib/api/hooks/useShopping";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

/** Sum of the estimated prices of ticked items, in paisa. */
export function boughtTotal(items: ShoppingItem[]): number {
  return items.reduce((s, i) => (i.checkedAt != null ? s + (i.estPricePaisa ?? 0) : s), 0);
}

export interface ToExpenseButtonProps {
  items: ShoppingItem[];
  onPress: () => void;
  busy?: boolean;
}

/** "বাজারে ৳ ৬১০ লিখুন": turns the ticked items into an expense draft (FR-SHOP-03). */
export function ToExpenseButton({ items, onPress, busy }: ToExpenseButtonProps) {
  const t = useT();
  const { money } = useFormat();
  const total = boughtTotal(items);
  return (
    <>
      <button type="button" className="shop-expense" disabled={busy || total <= 0} onClick={onPress}>
        <Icon name="receipt" size={28} />
        {t("shop.toExpense", { amount: money(total) })}
      </button>
      <div className="shop-help">{t("shop.toExpenseHelp")}</div>
    </>
  );
}
