import { Router, type IRouter } from "express";
import {
  db,
  itemsTable,
  itemEventsTable,
  locationsTable,
  unitsTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

// План закупок: «что докупить и что проще привезти из другого места».
// Расход считается по журналу списаний (out/adjust с отрицательным delta;
// move — перемещение, не расход) за окно windowDays; прогноз на horizonDays.
// Порог запаса: max(minQuantity, прогноз). Дефицит закрывается сначала
// перемещением из того же «продукта» (тот же name+sku, как при merge в
// POST /items/:id/move) в другом месте с излишком, остаток — на покупку.
const DEFAULT_HORIZON_DAYS = 30;
const DEFAULT_WINDOW_DAYS = 90;
const MAX_ROWS = 200;

function clampInt(raw: unknown, fallback: number, min: number, max: number) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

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

// Ключ «того же продукта» совпадает с ключом слияния в move: точное имя и
// sku (NULL равен NULL) — иначе предложенное перемещение не смёржится.
function productKey(name: string, sku: string | null) {
  return `${name}\u0000${sku ?? ""}`;
}

router.get("/purchase-plan", requireAuth, async (req, res): Promise<void> => {
  const userId = req.session.userId!;
  const horizonDays = clampInt(
    req.query.horizonDays,
    DEFAULT_HORIZON_DAYS,
    7,
    365,
  );
  const windowDays = clampInt(
    req.query.windowDays,
    DEFAULT_WINDOW_DAYS,
    7,
    365,
  );

  const items = await db
    .select({
      id: itemsTable.id,
      name: itemsTable.name,
      sku: itemsTable.sku,
      quantity: itemsTable.quantity,
      minQuantity: itemsTable.minQuantity,
      locationId: itemsTable.locationId,
      locationName: sql<string>`COALESCE(${locationsTable.name}, ${itemsTable.location}, '')`,
      unit: sql<
        string | null
      >`COALESCE(${unitsTable.symbol}, ${itemsTable.unit})`,
    })
    .from(itemsTable)
    .leftJoin(locationsTable, eq(itemsTable.locationId, locationsTable.id))
    .leftJoin(unitsTable, eq(itemsTable.unitId, unitsTable.id))
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false`,
    );

  const windowStart = new Date();
  windowStart.setDate(windowStart.getDate() - windowDays);

  // Списоканий может не быть вовсе — LEFT JOIN по агрегату допустим (0).
  const usage = await db
    .select({
      itemId: itemEventsTable.itemId,
      consumed: sql<number>`COALESCE(SUM(-${itemEventsTable.delta}), 0)::int`,
    })
    .from(itemEventsTable)
    .where(
      sql`${itemEventsTable.userId} = ${userId}
        AND ${itemEventsTable.type} IN ('out', 'adjust')
        AND ${itemEventsTable.delta} < 0
        AND ${itemEventsTable.createdAt} >= ${windowStart.toISOString()}`,
    )
    .groupBy(itemEventsTable.itemId);
  const consumedById = new Map(usage.map((u) => [u.itemId, u.consumed]));

  // 1) Целевой порог и дефицит по каждой карточке.
  const rows: PlanRow[] = items.map((it) => {
    const consumed = consumedById.get(it.id) ?? 0;
    const ratePerDay = consumed / windowDays;
    const forecast = Math.ceil(ratePerDay * horizonDays);
    const target = Math.max(it.minQuantity ?? 0, forecast);
    const reasons: string[] = [];
    if (it.minQuantity != null && it.quantity < it.minQuantity)
      reasons.push("below-min");
    if (forecast > 0 && it.quantity < forecast) reasons.push("usage-rate");
    const daysLeft =
      ratePerDay > 0 ? Math.floor(it.quantity / ratePerDay) : null;
    return {
      itemId: it.id,
      name: it.name,
      sku: it.sku,
      locationId: it.locationId,
      locationName: it.locationName,
      unit: it.unit,
      quantity: it.quantity,
      minQuantity: it.minQuantity,
      monthlyUse: Math.round(ratePerDay * 300) / 10,
      daysLeft,
      target,
      reasons,
      suggestBuy: Math.max(0, target - it.quantity),
      move: null,
    };
  });

  // 2) Перемещения: излишек карточки — всё, что выше её собственного порога.
  const surplusByKey = new Map<string, PlanRow[]>();
  for (const row of rows) {
    if (row.suggestBuy > 0) continue;
    const surplus = row.quantity - row.target;
    if (surplus <= 0) continue;
    const key = productKey(row.name, row.sku);
    const bucket = surplusByKey.get(key);
    if (bucket) bucket.push(row);
    else surplusByKey.set(key, [row]);
  }
  const deficits = rows
    .filter((r) => r.suggestBuy > 0)
    .sort((a, b) => b.suggestBuy - a.suggestBuy);
  for (const row of deficits) {
    const donors = (surplusByKey.get(productKey(row.name, row.sku)) ?? [])
      .filter(
        (d) =>
          row.locationId != null &&
          (d.locationId ?? null) !== (row.locationId ?? null),
      )
      .sort(
        (a, b) =>
          b.quantity - b.target - (a.quantity - a.target) ||
          a.itemId - b.itemId,
      );
    for (const donor of donors) {
      if (row.suggestBuy <= 0) break;
      const available = donor.quantity - donor.target;
      if (available <= 0) continue;
      const qty = Math.min(row.suggestBuy, available);
      row.move = {
        fromItemId: donor.itemId,
        fromLocationId: donor.locationId,
        fromLocationName: donor.locationName,
        quantity: qty,
      };
      row.suggestBuy -= qty;
      donor.quantity -= qty;
    }
  }

  // В план попадают только карточки с реальным дефицитом (покупка и/или
  // перемещение); «просто мало, но перекроем на месте» — не план.
  const plan = rows
    .filter((r) => r.suggestBuy > 0 || r.move !== null)
    .sort(
      (a, b) =>
        b.suggestBuy +
          (b.move?.quantity ?? 0) -
          (a.suggestBuy + (a.move?.quantity ?? 0)) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, MAX_ROWS);

  res.json({
    generatedAt: new Date().toISOString(),
    horizonDays,
    windowDays,
    items: plan,
  });
});

export default router;
