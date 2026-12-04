import { Router, type IRouter } from "express";
import { db, itemEventsTable, itemsTable, locationsTable } from "@workspace/db";
import { and, desc, eq, sql } from "drizzle-orm";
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

// POST /items/:id/move { toLocationId, quantity?, reason? } — перемещение
// между местами хранения. Полное перемещение меняет locationId товара;
// частичное пополняет/создаёт карточку товара в месте-приёмнике и списывает
// количество с источника. Все движения попадают в журнал с именами мест.
router.post("/items/:id/move", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: "Invalid item id" });
    return;
  }
  const toLocationId = Number(req.body?.toLocationId);
  const qtyRaw = req.body?.quantity;
  const reasonRaw = req.body?.reason;
  const reason =
    typeof reasonRaw === "string" && reasonRaw.trim()
      ? reasonRaw.trim().slice(0, 200)
      : null;
  if (!Number.isInteger(toLocationId) || toLocationId <= 0) {
    res.status(400).json({ error: "toLocationId must be a positive integer" });
    return;
  }
  const quantity = qtyRaw == null || qtyRaw === "" ? null : Number(qtyRaw);
  if (
    quantity != null &&
    (!Number.isInteger(quantity) || quantity <= 0 || quantity > 2147483647)
  ) {
    res.status(400).json({ error: "quantity must be a positive integer" });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [toLocation] = await tx
      .select({ id: locationsTable.id, name: locationsTable.name })
      .from(locationsTable)
      .where(
        and(
          eq(locationsTable.id, toLocationId),
          eq(locationsTable.userId, userId),
        ),
      );
    if (!toLocation) return { status: 400 as const, error: "Unknown location" };

    const [source] = await tx
      .select()
      .from(itemsTable)
      .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)))
      .for("key share");
    if (!source) return { status: 404 as const };

    const fromName = source.locationId
      ? ((
          await tx
            .select({ name: locationsTable.name })
            .from(locationsTable)
            .where(eq(locationsTable.id, source.locationId))
        ).at(0)?.name ?? null)
      : null;

    const moveQty = quantity ?? source.quantity;
    if (moveQty <= 0 || moveQty > source.quantity) {
      return {
        status: 400 as const,
        error: "Insufficient stock for move",
      };
    }
    if (source.locationId === toLocationId) {
      return {
        status: 400 as const,
        error: "Item is already at that location",
      };
    }

    if (moveQty === source.quantity) {
      // Полное перемещение: переезжает сама карточка товара.
      const [moved] = await tx
        .update(itemsTable)
        .set({ locationId: toLocationId })
        .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)))
        .returning({ id: itemsTable.id, quantity: itemsTable.quantity });
      return {
        status: 200 as const,
        wholeMove: true as const,
        movedId: moved!.id,
        quantity: moved!.quantity,
        fromName,
        toName: toLocation.name,
      };
    }

    const [sourceUpdated] = await tx
      .update(itemsTable)
      .set({ quantity: source.quantity - moveQty })
      .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)))
      .returning({ id: itemsTable.id, quantity: itemsTable.quantity });

    // Карточка-получатель в целевом месте: тот же name и sku — пополняем,
    // иначе — создаём копию.
    const [existing] = await tx
      .select({ id: itemsTable.id })
      .from(itemsTable)
      .where(
        and(
          eq(itemsTable.userId, userId),
          eq(itemsTable.locationId, toLocationId),
          eq(itemsTable.name, source.name),
          source.sku == null
            ? sql`${itemsTable.sku} IS NULL`
            : eq(itemsTable.sku, source.sku),
        ),
      )
      .for("key share");

    let targetId: number;
    let targetQty: number;
    if (existing) {
      const [merged] = await tx
        .update(itemsTable)
        .set({ quantity: sql`${itemsTable.quantity} + ${moveQty}` })
        .where(
          and(eq(itemsTable.id, existing.id), eq(itemsTable.userId, userId)),
        )
        .returning({ id: itemsTable.id, quantity: itemsTable.quantity });
      targetId = merged!.id;
      targetQty = merged!.quantity;
    } else {
      const {
        id: _id,
        userId: _u,
        createdAt: _c,
        updatedAt: _up,
        locationId: _l,
        quantity: _q,
        ...copy
      } = source;
      const [created] = await tx
        .insert(itemsTable)
        .values({
          ...copy,
          userId,
          locationId: toLocationId,
          quantity: moveQty,
        })
        .returning({ id: itemsTable.id, quantity: itemsTable.quantity });
      targetId = created!.id;
      targetQty = created!.quantity;
    }

    return {
      status: 200 as const,
      wholeMove: false as const,
      sourceUpdated: sourceUpdated!,
      targetId,
      targetQty,
      moveQty,
      fromName,
      toName: toLocation.name,
    };
  });

  if (result.status === 404) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  if (result.status === 400) {
    res.status(400).json({ error: result.error });
    return;
  }

  if (result.wholeMove) {
    await recordItemEvent(userId, result.movedId, "move", {
      quantityAfter: result.quantity,
      fromLocation: result.fromName,
      toLocation: result.toName,
      reason,
    });
    res.json({
      movedItemId: result.movedId,
      targetItemId: result.movedId,
      quantity: result.quantity,
    });
    return;
  }

  await recordItemEvent(userId, itemId, "move", {
    delta: -result.moveQty,
    quantityAfter: result.sourceUpdated.quantity,
    fromLocation: result.fromName,
    toLocation: result.toName,
    reason,
  });
  await recordItemEvent(userId, result.targetId, "move", {
    delta: result.moveQty,
    quantityAfter: result.targetQty,
    fromLocation: result.fromName,
    toLocation: result.toName,
    reason,
  });

  res.json({
    movedItemId: itemId,
    targetItemId: result.targetId,
    quantity: result.moveQty,
  });
});

export default router;
