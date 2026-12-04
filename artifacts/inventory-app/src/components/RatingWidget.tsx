// Рейтинг 0..5 + комментарий «брал — понравилось/нет». Смысл — увидеть свою
// оценку при скане в магазине: товар хранится и после обнуления остатка.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListItemsQueryKey,
  getGetItemQueryKey,
} from "@workspace/api-client-react";
import type { Item } from "@workspace/api-client-react";
import { Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function RatingStars({
  value,
  size = "sm",
}: {
  value: number;
  size?: "sm" | "md";
}) {
  return (
    <span
      className="inline-flex items-center gap-0.5 align-middle"
      aria-label={`${value}/5`}
      data-testid="rating-stars"
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={cn(
            size === "sm" ? "w-3 h-3" : "w-4 h-4",
            n <= value
              ? "fill-amber-400 text-amber-400"
              : "text-muted-foreground/40",
          )}
        />
      ))}
      {value === 0 && (
        <span
          className="text-xs text-destructive ml-1"
          data-testid="rating-zero"
        >
          0
        </span>
      )}
    </span>
  );
}

export function RatingWidget({ item }: { item: Item }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState(item.ratingComment ?? "");
  const [busy, setBusy] = useState(false);

  const save = async (data: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(`${BASE}/api/items/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error(String(res.status));
      const fresh = await res.json();
      queryClient.setQueryData<Item>(getGetItemQueryKey(item.id), (old) =>
        old ? { ...old, ...fresh } : old,
      );
      queryClient.invalidateQueries({ queryKey: getListItemsQueryKey() });
      return true;
    } catch {
      toast({ variant: "destructive", title: t("rating.saveFailed") });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rating = item.rating;
  const pick = (n: number) => void save({ rating: n });

  return (
    <div
      className="bg-card rounded-xl border border-border p-4 space-y-3"
      data-testid="rating-widget"
    >
      <h3 className="font-semibold">{t("rating.title")}</h3>
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => pick(0)}
          disabled={busy}
          className={cn(
            "px-2 py-1 rounded-md border text-xs",
            rating === 0
              ? "border-destructive text-destructive font-medium"
              : "border-border text-muted-foreground",
          )}
          data-testid="rating-pick-0"
        >
          {t("rating.bad")}
        </button>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${n}/5`}
            onClick={() => pick(n)}
            disabled={busy}
            className="p-0.5"
            data-testid={`rating-pick-${n}`}
          >
            <Star
              className={cn(
                "w-6 h-6",
                rating != null && n <= rating
                  ? "fill-amber-400 text-amber-400"
                  : "text-muted-foreground/40",
              )}
            />
          </button>
        ))}
        {rating != null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void save({ rating: null, ratingComment: null })}
            disabled={busy}
            data-testid="rating-clear"
          >
            <X className="w-4 h-4" />
          </Button>
        )}
      </div>
      <div className="space-y-2">
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t("rating.commentPlaceholder")}
          maxLength={500}
          rows={2}
          disabled={busy}
          data-testid="input-rating-comment"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || comment === (item.ratingComment ?? "")}
          onClick={async () => {
            if (await save({ ratingComment: comment.trim() || null })) {
              toast({ title: t("rating.saved") });
            }
          }}
          data-testid="button-rating-comment-save"
        >
          {t("rating.saveComment")}
        </Button>
      </div>
    </div>
  );
}
