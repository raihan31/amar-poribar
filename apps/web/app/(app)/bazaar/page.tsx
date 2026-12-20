"use client";

import "@/styles/bazaar.css";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AddItemBar } from "@/components/features/shopping/AddItemBar";
import { ItemRow } from "@/components/features/shopping/ItemRow";
import { ToExpenseButton } from "@/components/features/shopping/ToExpenseButton";
import { BackHeader } from "@/components/shell/BackHeader";
import { useFamily } from "@/components/shell/useFamily";
import { Spinner } from "@/components/ui/Spinner";
import { Toast } from "@/components/ui/Toast";
import { useMembers } from "@/lib/api/hooks/useFamilyData";
import { useShopping } from "@/lib/api/hooks/useShopping";
import { useFormat } from "@/lib/i18n/format";
import { useT } from "@/lib/i18n/useT";

/** F5 shared bazaar list: everyone edits at once (FR-SHOP-01..03, AC-37). */
export default function BazaarPage() {
  const t = useT();
  const router = useRouter();
  const { money, num } = useFormat();
  const { family, me } = useFamily();
  const members = useMembers(family.id);
  const shop = useShopping(family.id, me?.id ?? null);
  const [failed, setFailed] = useState(false);

  const nameOf = (userId: string): string => {
    const m = (members.data ?? []).find((x) => (x as { userId?: string }).userId === userId) as
      { name?: string | null } | undefined;
    return m?.name ?? t("shop.someone");
  };

  const toExpense = async () => {
    try {
      const res = await shop.toExpense();
      router.push(`/add?draft=${encodeURIComponent(JSON.stringify(res.draft))}`);
    } catch {
      setFailed(true);
    }
  };

  const { totals } = shop;
  return (
    <>
      <BackHeader title={t("shop.title")} />
      <main className="shop">
        <p className="shop-subtitle">{t("shop.subtitle")}</p>
        {shop.isLoading ? (
          <Spinner label={t("common.loading")} />
        ) : shop.items.length === 0 ? (
          <p className="shop-empty">{t("shop.empty")}</p>
        ) : (
          <ul className="shop-list">
            {shop.items.map((i) => (
              <ItemRow key={i.id} item={i} author={nameOf(i.addedBy)} onToggle={shop.toggle} />
            ))}
          </ul>
        )}
        <div className="shop-summary">
          <div>
            <div className="shop-sum-label">{t("shop.boughtSummary", { n: num(totals.boughtCount) })}</div>
            <div className="shop-sum-big">{money(totals.boughtPaisa)}</div>
          </div>
          <div className="shop-sum-end">
            <div className="shop-sum-label">{t("shop.todoSummary", { n: num(totals.todoCount) })}</div>
            <div className="shop-sum-mid">{t("shop.approx", { amount: money(totals.todoPaisa) })}</div>
          </div>
        </div>
        <div className="shop-spacer" />
        <AddItemBar onAdd={(v) => void shop.add(v).catch(() => setFailed(true))} />
        <ToExpenseButton items={shop.items} onPress={() => void toExpense()} busy={shop.toExpensePending} />
      </main>
      {(failed || shop.isError) && <Toast message={t("shop.failed")} onDone={() => setFailed(false)} />}
    </>
  );
}
