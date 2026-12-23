import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  getListItemsQueryKey,
  getListShoppingListQueryKey,
  getGetItemQueryKey,
  useAddToShoppingList,
  useListShoppingList,
  useUpdateShoppingListItem,
  type ShoppingListItem,
} from "@workspace/api-client-react";
import { itemEventsQueryKey } from "@/components/ItemEventTimeline";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  ArrowLeftRight,
  ClipboardList,
  Loader2,
  ShoppingCart,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export const purchasePlanQueryKey = ["purchase-plan"] as const;

type PlanRow = {
  itemId: number;
  name: string;
  sku: string | null;
  locationId: number | null;
  locationName: string;
  unit: string | null;
  quantity: number;
  minQuantity: number | null;
  monthlyUse: number;
  daysLeft: number | null;
  target: number;
  reasons: string[];
  suggestBuy: number;
  move: {
    fromItemId: number;
    fromLocationId: number | null;
    fromLocationName: string;
    quantity: number;
  } | null;
};

type PlanResponse = {
  generatedAt: string;
  horizonDays: number;
  windowDays: number;
  items: PlanRow[];
};

async function api<T>(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}/api${path}`, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...init,
  });
  const data = (await res.json().catch(() => null)) as T | null;
  return { status: res.status, data };
}

// «План закупок»: серверный подбор по расходу из журнала + minQuantity
// (GET /purchase-plan). Дефицит сначала закрывается перемещением того же
// продукта (name+sku) из другого места, остаток — покупкой. Отдельного
// пункта навигации нет: корзина и есть план — секция на «Списке покупок».
export function PurchasePlan() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<number | null>(null);

  const { data: plan, isLoading } = useQuery({
    queryKey: purchasePlanQueryKey,
    queryFn: async () => {
      const r = await api<PlanResponse>("/purchase-plan");
      if (r.status !== 200 || !r.data) throw new Error("plan failed");
      return r.data;
    },
  });

  const { data: cart = [] } = useListShoppingList();
  const add = useAddToShoppingList();
  const updateCart = useUpdateShoppingListItem();

  const invalidateAll = (ids: number[] = []) => {
    queryClient.invalidateQueries({ queryKey: getListShoppingListQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListItemsQueryKey() });
    queryClient.invalidateQueries({ queryKey: itemEventsQueryKey });
    queryClient.invalidateQueries({ queryKey: purchasePlanQueryKey });
    for (const id of ids) {
      queryClient.invalidateQueries({ queryKey: getGetItemQueryKey(id) });
    }
  };

  // Инвалидация без патча кэша = гонка: второй клик до рефетча не видит
  // позицию и делает POST-дубль (поймано CI-регрессией). Кэш правим сразу
  // из ответа сервера, invalidate добирает остальное.
  const patchCartCache = (
    fn: (old: ShoppingListItem[]) => ShoppingListItem[],
  ) =>
    queryClient.setQueryData<ShoppingListItem[]>(
      getListShoppingListQueryKey(),
      (old) => fn(old ?? []),
    );

  const addToCart = (row: PlanRow) => {
    const qty = row.suggestBuy;
    if (qty <= 0) return;
    const entry = cart.find((e) => e.itemId === row.itemId && !e.checked);
    if (entry) {
      const next = (entry.quantity ?? 0) + qty;
      const id = entry.id;
      updateCart.mutate(
        { id, data: { quantity: next } },
        {
          onSuccess: () => {
            patchCartCache((old) =>
              old.map((e) => (e.id === id ? { ...e, quantity: next } : e)),
            );
            invalidateAll([row.itemId]);
          },
          onError: () =>
            toast({ title: t("shopping.addFailed"), variant: "destructive" }),
        },
      );
    } else {
      add.mutate(
        { data: { itemId: row.itemId, name: row.name, quantity: qty } },
        {
          onSuccess: (created) => {
            patchCartCache((old) =>
              old.some((e) => e.id === created.id) ? old : [...old, created],
            );
            invalidateAll([row.itemId]);
          },
          onError: () =>
            toast({ title: t("shopping.addFailed"), variant: "destructive" }),
        },
      );
    }
  };

  const move = async (row: PlanRow) => {
    if (!row.move || row.locationId == null) return;
    setBusyId(row.itemId);
    const r = await api<{ movedItemId: number; targetItemId: number }>(
      `/items/${row.move.fromItemId}/move`,
      {
        method: "POST",
        body: JSON.stringify({
          toLocationId: row.locationId,
          quantity: row.move.quantity,
          reason: t("plan.moveReason"),
        }),
      },
    );
    setBusyId(null);
    if (r.status !== 200 || !r.data) {
      toast({ title: t("plan.moveFailed"), variant: "destructive" });
      return;
    }
    toast({
      title: t("plan.moveDone", {
        name: row.name,
        qty: row.move.quantity,
        from: row.move.fromLocationName || t("plan.noLocation"),
      }),
    });
    invalidateAll([row.itemId, r.data.movedItemId, r.data.targetItemId]);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center p-6">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!plan || plan.items.length === 0) return null;

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-muted/30 flex items-center gap-2">
        <ClipboardList className="w-4 h-4 text-muted-foreground" />
        <div className="text-sm font-semibold">{t("plan.title")}</div>
        <div className="ml-auto text-xs text-muted-foreground">
          {t("plan.subtitle", { horizon: plan.horizonDays })}
        </div>
      </div>
      <div className="divide-y divide-border">
        {plan.items.map((row) => (
          <div
            key={row.itemId}
            className="px-4 py-3 flex items-start gap-3"
            data-testid={`plan-row-${row.itemId}`}
          >
            <div className="flex-1 min-w-0">
              <div className="font-medium leading-tight truncate">
                {row.name}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {t("plan.stockLine", {
                  qty: row.quantity,
                  unit: row.unit ?? "",
                  target: row.target,
                  location: row.locationName || t("plan.noLocation"),
                })}
                {row.monthlyUse > 0 && (
                  <span className="ml-2">
                    {t("plan.usageLine", {
                      perMonth: row.monthlyUse,
                      days: row.daysLeft ?? "—",
                    })}
                  </span>
                )}
              </div>
            </div>
            <div className="shrink-0 flex flex-col items-end gap-1.5">
              {row.move && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  disabled={busyId === row.itemId}
                  onClick={() => void move(row)}
                  data-testid={`plan-move-${row.itemId}`}
                >
                  {busyId === row.itemId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  )}
                  {t("plan.moveAction", {
                    qty: row.move.quantity,
                    from: row.move.fromLocationName || t("plan.noLocation"),
                  })}
                </Button>
              )}
              {row.suggestBuy > 0 && (
                <Button
                  size="sm"
                  variant={row.move ? "outline" : "default"}
                  className="h-7 gap-1.5 text-xs"
                  disabled={add.isPending || updateCart.isPending}
                  onClick={() => addToCart(row)}
                  data-testid={`plan-buy-${row.itemId}`}
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  {t("plan.buyAction", { qty: row.suggestBuy })}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
