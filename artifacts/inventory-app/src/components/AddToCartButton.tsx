import {
  getListShoppingListQueryKey,
  useAddToShoppingList,
  useListShoppingList,
  useUpdateShoppingListItem,
  type Item,
  type ShoppingListItem,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// «Корзина» (список покупок) прямо из списка товаров: клик добавляет позицию
// (или +1 к уже лежащей в корзине), повторные клики не дублируют запись —
// количество растёт на значке. «Куплено» снимается на странице списка.
export function AddToCartButton({
  item,
  className,
}: {
  item: Item;
  className?: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: entries = [] } = useListShoppingList();
  const add = useAddToShoppingList();
  const update = useUpdateShoppingListItem();

  const entry = entries.find((e) => e.itemId === item.id && !e.checked);
  const inCart = Boolean(entry);
  const busy = add.isPending || update.isPending;

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: getListShoppingListQueryKey(),
    });

  // Голая invalidate — гонка: повторный клик до рефетча видит пустой кэш
  // и делает POST-дубль. Патчим кэш сразу из ответа сервера.
  const patchCache = (fn: (old: ShoppingListItem[]) => ShoppingListItem[]) =>
    queryClient.setQueryData<ShoppingListItem[]>(
      getListShoppingListQueryKey(),
      (old) => fn(old ?? []),
    );

  const handleClick = () => {
    if (entry) {
      const next = (entry.quantity ?? 1) + 1;
      const id = entry.id;
      update.mutate(
        { id, data: { quantity: next } },
        {
          onSuccess: () => {
            patchCache((old) =>
              old.map((e) => (e.id === id ? { ...e, quantity: next } : e)),
            );
            invalidate();
          },
        },
      );
    } else {
      add.mutate(
        { data: { itemId: item.id, name: item.name, quantity: 1 } },
        {
          onSuccess: (created) => {
            patchCache((old) =>
              old.some((e) => e.id === created.id) ? old : [...old, created],
            );
            invalidate();
          },
        },
      );
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled={busy}
      onClick={handleClick}
      aria-label={inCart ? t("inventory.inCart") : t("inventory.addToCart")}
      title={
        inCart ? t("inventory.cartQty", { n: entry?.quantity ?? 1 }) : undefined
      }
      data-testid={`add-to-cart-${item.id}`}
      className={cn(
        "relative h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground",
        inCart && "text-primary",
        className,
      )}
    >
      <ShoppingCart className={cn("h-4 w-4", inCart && "fill-primary/20")} />
      {inCart && (
        <span className="absolute -right-1 -top-1 min-w-[14px] rounded-full bg-primary px-1 text-center text-[9px] font-bold leading-[14px] text-primary-foreground">
          {entry?.quantity ?? 1}
        </span>
      )}
    </Button>
  );
}
