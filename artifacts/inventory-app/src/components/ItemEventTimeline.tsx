import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { formatPrice } from "@/lib/price";

export type ItemEvent = {
  id: number;
  itemId: number;
  type: string;
  delta: number | null;
  quantityAfter: number | null;
  price: number | null;
  reason: string | null;
  fromLocation: string | null;
  toLocation: string | null;
  createdAt: string;
};

async function fetchItemEvents(itemId: number): Promise<ItemEvent[]> {
  const res = await fetch(`/api/item-events?itemId=${itemId}&limit=100`);
  if (!res.ok) throw new Error(`events ${res.status}`);
  return (await res.json()) as ItemEvent[];
}

export const itemEventsQueryKey = ["item-events"] as const;

export function itemEventsQueryKeyFor(itemId: number): readonly unknown[] {
  return [...itemEventsQueryKey, itemId];
}

export function ItemEventTimeline({ itemId }: { itemId: number }) {
  const { t, i18n } = useTranslation();
  const { data, isLoading } = useQuery({
    queryKey: itemEventsQueryKeyFor(itemId),
    queryFn: () => fetchItemEvents(itemId),
  });

  const locale = i18n.language === "en" ? "en-GB" : "ru-RU";

  return (
    <div className="bg-card rounded-xl border border-border overflow-hidden">
      <div className="bg-muted/50 p-4 border-b border-border">
        <h3 className="font-semibold text-sm uppercase tracking-wider">
          {t("events.title")}
        </h3>
      </div>
      <div className="p-4">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">…</p>
        ) : !data || data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("events.empty")}</p>
        ) : (
          <ul className="space-y-3">
            {data.map((ev) => (
              <li
                key={ev.id}
                className="flex items-start justify-between gap-3 text-sm border-b border-border border-dashed last:border-0 pb-2 last:pb-0"
              >
                <div className="min-w-0">
                  <span className="font-medium">{t(`events.${ev.type}`)}</span>
                  {ev.reason ? (
                    <span className="text-muted-foreground">
                      {" · "}
                      {ev.reason}
                    </span>
                  ) : null}
                  {ev.type === "move" && (ev.fromLocation || ev.toLocation) ? (
                    <p className="text-xs text-muted-foreground truncate">
                      {ev.fromLocation || "—"} → {ev.toLocation || "—"}
                    </p>
                  ) : null}
                  {ev.price != null ? (
                    <p className="text-xs text-muted-foreground">
                      {formatPrice(ev.price)}
                    </p>
                  ) : null}
                </div>
                <div className="text-right shrink-0">
                  {ev.delta != null && ev.delta !== 0 ? (
                    <span
                      className={`font-mono font-bold ${
                        ev.delta > 0 ? "text-primary" : "text-destructive"
                      }`}
                    >
                      {ev.delta > 0 ? `+${ev.delta}` : ev.delta}
                    </span>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {new Date(ev.createdAt).toLocaleString(locale, {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
