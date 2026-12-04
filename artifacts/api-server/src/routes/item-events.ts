import { Router, type IRouter } from "express";
import { db, itemEventsTable, itemsTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import { recordItemEvent } from "../services/item-events";

const router: IRouter = Router();

// GET /item-events?itemId=<n>&limit=<1..500> — журнал одного товара.
router.get("/item-events", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const itemId = Number(req.query.itemId);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: "itemId must be a positive integer" });
    return;
  }
  const rawLimit = Number(req.query.limit ?? 200);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(500, Math.max(1, Math.trunc(rawLimit)))
    : 200;

  const [item] = await db
    .select({ id: itemsTable.id })
    .from(itemsTable)
    .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)));
  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }

  const events = await db
    .select()
    .from(itemEventsTable)
    .where(
      and(
        eq(itemEventsTable.userId, userId),
        eq(itemEventsTable.itemId, itemId),
      ),
    )
    .orderBy(desc(itemEventsTable.createdAt), desc(itemEventsTable.id))
    .limit(limit);

  res.json(events);
});

// POST /items/:id/adjust { delta, reason? } — приход (delta>0) / списание
// (delta<0) с указанием причины; остаток не может стать отрицательным.
router.post("/items/:id/adjust", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: "Invalid item id" });
    return;
  }
  const delta = Number(req.body?.delta);
  const reasonRaw = req.body?.reason;
  const reason =
    typeof reasonRaw === "string" && reasonRaw.trim()
      ? reasonRaw.trim().slice(0, 200)
      : null;
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 2147483647) {
    res.status(400).json({ error: "delta must be a non-zero integer" });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ quantity: itemsTable.quantity })
      .from(itemsTable)
      .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)))
      .for("key share");
    if (!current) return null;
    const next = current.quantity + delta;
    if (next < 0) {
      return { insufficient: true as const };
    }
    const [updated] = await tx
      .update(itemsTable)
      .set({ quantity: next })
      .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)))
      .returning({ id: itemsTable.id, quantity: itemsTable.quantity });
    return { item: updated };
  });

  if (!result) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  if ("insufficient" in result) {
    res.status(400).json({ error: "Insufficient stock for write-off" });
    return;
  }

  await recordItemEvent(userId, itemId, delta > 0 ? "in" : "out", {
    delta,
    quantityAfter: result.item.quantity,
    reason,
  });

  res.json({ id: result.item.id, quantity: result.item.quantity });
});

export default router;
