import { Router, type IRouter } from "express";
import {
  db,
  auditSessionsTable,
  auditSessionEntriesTable,
  locationsTable,
  itemsTable,
} from "@workspace/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

async function loadSessions(userId: number, activeOnly = false) {
  const rows = await db
    .select({
      id: auditSessionsTable.id,
      locationId: auditSessionsTable.locationId,
      locationName: locationsTable.name,
      note: auditSessionsTable.note,
      startedAt: auditSessionsTable.startedAt,
      endedAt: auditSessionsTable.endedAt,
      checked: sql`count(${auditSessionEntriesTable.id})::int`,
      found: sql`count(*) filter (where ${auditSessionEntriesTable.result} = 'found')::int`,
      missing: sql`count(*) filter (where ${auditSessionEntriesTable.result} = 'missing')::int`,
    })
    .from(auditSessionsTable)
    .leftJoin(
      locationsTable,
      eq(auditSessionsTable.locationId, locationsTable.id),
    )
    .leftJoin(
      auditSessionEntriesTable,
      eq(auditSessionEntriesTable.sessionId, auditSessionsTable.id),
    )
    .where(
      and(
        eq(auditSessionsTable.userId, userId),
        ...(activeOnly ? [isNull(auditSessionsTable.endedAt)] : []),
      ),
    )
    .groupBy(auditSessionsTable.id, locationsTable.name)
    .orderBy(desc(auditSessionsTable.startedAt), desc(auditSessionsTable.id))
    .limit(50);
  return rows.map((r) => ({
    id: r.id,
    locationId: r.locationId,
    locationName: r.locationName,
    note: r.note,
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    checked: r.checked,
    found: r.found,
    missing: r.missing,
  }));
}

async function findActiveSession(userId: number) {
  const [session] = await db
    .select()
    .from(auditSessionsTable)
    .where(
      and(
        eq(auditSessionsTable.userId, userId),
        isNull(auditSessionsTable.endedAt),
      ),
    )
    .limit(1);
  return session ?? null;
}

// GET /audit-sessions/current — активная сессия (или 204).
router.get("/audit-sessions/current", requireAuth, async (req, res) => {
  const session = await findActiveSession(req.session.userId!);
  if (!session) {
    res.status(204).end();
    return;
  }
  res.json({
    id: session.id,
    locationId: session.locationId,
    note: session.note,
    startedAt: session.startedAt.toISOString(),
  });
});

// POST /audit-sessions { locationId?, note? } — начать обход.
// Активная сессия у пользователя ровно одна (проверка в транзакции).
router.post("/audit-sessions", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const locRaw = req.body?.locationId;
  const noteRaw = req.body?.note;
  const locationId = locRaw == null || locRaw === "" ? null : Number(locRaw);
  if (
    locationId != null &&
    (!Number.isInteger(locationId) || locationId <= 0)
  ) {
    res.status(400).json({ error: "locationId must be a positive integer" });
    return;
  }
  const note =
    typeof noteRaw === "string" && noteRaw.trim()
      ? noteRaw.trim().slice(0, 500)
      : null;

  const created = await db.transaction(async (tx) => {
    const active = await tx
      .select({ id: auditSessionsTable.id })
      .from(auditSessionsTable)
      .where(
        and(
          eq(auditSessionsTable.userId, userId),
          isNull(auditSessionsTable.endedAt),
        ),
      )
      .for("key share")
      .limit(1);
    if (active.length > 0) return { conflict: true as const };
    if (locationId != null) {
      const [loc] = await tx
        .select({ id: locationsTable.id })
        .from(locationsTable)
        .where(
          and(
            eq(locationsTable.id, locationId),
            eq(locationsTable.userId, userId),
          ),
        );
      if (!loc) return { badLocation: true as const };
    }
    const [row] = await tx
      .insert(auditSessionsTable)
      .values({ userId, locationId, note })
      .returning();
    return { session: row };
  });
  if ("conflict" in created) {
    res.status(409).json({ error: "An audit session is already active" });
    return;
  }
  if ("badLocation" in created) {
    res.status(400).json({ error: "Unknown location" });
    return;
  }
  res.status(201).json({
    id: created.session.id,
    locationId: created.session.locationId,
    note: created.session.note,
    startedAt: created.session.startedAt.toISOString(),
  });
});

// POST /audit-sessions/current/entry { itemId, itemName, result, quantity? }
// Отметка проверки в активной сессии. Повторная проверка того же товара
// перезаписывает результат (unique (sessionId,itemId)).
router.post("/audit-sessions/current/entry", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const itemId = Number(req.body?.itemId);
  const result = req.body?.result;
  const itemNameRaw = req.body?.itemName;
  const qtyRaw = req.body?.quantity;
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: "itemId must be a positive integer" });
    return;
  }
  if (result !== "found" && result !== "missing") {
    res.status(400).json({ error: "result must be found or missing" });
    return;
  }
  const itemName =
    typeof itemNameRaw === "string" && itemNameRaw.trim()
      ? itemNameRaw.trim().slice(0, 300)
      : null;
  const quantity = qtyRaw == null || qtyRaw === "" ? null : Number(qtyRaw);
  if (quantity != null && !Number.isInteger(quantity)) {
    res.status(400).json({ error: "quantity must be an integer" });
    return;
  }

  const applied = await db.transaction(async (tx) => {
    const [session] = await tx
      .select({ id: auditSessionsTable.id })
      .from(auditSessionsTable)
      .where(
        and(
          eq(auditSessionsTable.userId, userId),
          isNull(auditSessionsTable.endedAt),
        ),
      )
      .limit(1);
    if (!session) return null;
    const [item] = await tx
      .select({ id: itemsTable.id, name: itemsTable.name })
      .from(itemsTable)
      .where(and(eq(itemsTable.id, itemId), eq(itemsTable.userId, userId)));
    if (!item) return { notFound: true as const };
    const name = itemName ?? item.name;
    const [entry] = await tx
      .insert(auditSessionEntriesTable)
      .values({
        sessionId: session.id,
        userId,
        itemId,
        itemName: name,
        result,
        quantity,
      })
      .onConflictDoUpdate({
        target: [
          auditSessionEntriesTable.sessionId,
          auditSessionEntriesTable.itemId,
        ],
        set: { result, quantity, itemName: name },
      })
      .returning({ id: auditSessionEntriesTable.id });
    return { entryId: entry.id };
  });
  if (applied === null) {
    res.status(404).json({ error: "No active audit session" });
    return;
  }
  if ("notFound" in applied) {
    res.status(400).json({ error: "Unknown item" });
    return;
  }
  res.json({ ok: true, entryId: applied.entryId });
});

// POST /audit-sessions/current/end — завершить активную сессию, вернуть сводку.
router.post("/audit-sessions/current/end", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const ended = await db
    .update(auditSessionsTable)
    .set({ endedAt: new Date() })
    .where(
      and(
        eq(auditSessionsTable.userId, userId),
        isNull(auditSessionsTable.endedAt),
      ),
    )
    .returning({ id: auditSessionsTable.id });
  if (ended.length === 0) {
    res.status(404).json({ error: "No active audit session" });
    return;
  }
  const [summary] = (await loadSessions(userId)).filter(
    (s) => s.id === ended[0].id,
  );
  res.json(summary);
});

// GET /audit-sessions — последние 50 сессий со сводками.
router.get("/audit-sessions", requireAuth, async (req, res) => {
  res.json(await loadSessions(req.session.userId!));
});

// GET /audit-sessions/:id — сессия и пометки (имена — снимки на момент проверки).
router.get("/audit-sessions/:id", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid session id" });
    return;
  }
  const [summary] = (await loadSessions(userId)).filter((s) => s.id === id);
  if (!summary) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const entries = await db
    .select({
      id: auditSessionEntriesTable.id,
      itemId: auditSessionEntriesTable.itemId,
      itemName: auditSessionEntriesTable.itemName,
      result: auditSessionEntriesTable.result,
      quantity: auditSessionEntriesTable.quantity,
      createdAt: auditSessionEntriesTable.createdAt,
    })
    .from(auditSessionEntriesTable)
    .innerJoin(
      auditSessionsTable,
      eq(auditSessionEntriesTable.sessionId, auditSessionsTable.id),
    )
    .where(
      and(
        eq(auditSessionEntriesTable.sessionId, id),
        eq(auditSessionsTable.userId, userId),
      ),
    )
    .orderBy(auditSessionEntriesTable.createdAt, auditSessionEntriesTable.id);
  res.json({
    ...summary,
    entries: entries.map((e) => ({
      id: e.id,
      itemId: e.itemId,
      itemName: e.itemName,
      result: e.result,
      quantity: e.quantity,
      createdAt: e.createdAt.toISOString(),
    })),
  });
});

export default router;
