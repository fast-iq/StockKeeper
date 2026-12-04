import { Router, type IRouter } from "express";
import { db, itemEventsTable, itemsTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";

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

export default router;
