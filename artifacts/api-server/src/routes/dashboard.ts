import { Router, type IRouter } from "express";
import {
  db,
  itemsTable,
  categoriesTable,
  itemEventsTable,
} from "@workspace/db";
import { eq, count, sum, sql, desc } from "drizzle-orm";
import { GetRecentItemsQueryParams } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/dashboard/stats", requireAuth, async (req, res): Promise<void> => {
  const userId = req.session.userId!;

  const [itemStats] = await db
    .select({
      totalItems: count(itemsTable.id),
      totalQuantity: sum(itemsTable.quantity),
    })
    .from(itemsTable)
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false`,
    );

  const [catStats] = await db
    .select({ totalCategories: count(categoriesTable.id) })
    .from(categoriesTable)
    .where(eq(categoriesTable.userId, userId));

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const [recentStats] = await db
    .select({ recentlyAdded: count(itemsTable.id) })
    .from(itemsTable)
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false AND ${itemsTable.createdAt} >= ${sevenDaysAgo.toISOString()}`,
    );

  // «Мало» больше не напоминает о нуле: 0 означает «закончилось и не нужно»
  // (для «нужно ещё» есть список покупок), и архив не учитываем вовсе.
  const [lowStockStats] = await db
    .select({ lowStockItems: count(itemsTable.id) })
    .from(itemsTable)
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false AND ${itemsTable.quantity} > 0 AND ${itemsTable.quantity} <= COALESCE(${itemsTable.minQuantity}, 2)`,
    );

  // Фича 6: стоимость склада, движение за сегодня, топ категорий по деньгам
  // и помесячная динамика прихода/списания (последние 6 месяцев).
  const [valueStats] = await db
    .select({
      totalValue: sql<number>`COALESCE(SUM(COALESCE(${itemsTable.price}, 0) * ${itemsTable.quantity}), 0)`,
    })
    .from(itemsTable)
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false`,
    );

  const [todayStats] = await db
    .select({
      todayIn: sql<number>`COALESCE(SUM(CASE WHEN ${itemEventsTable.delta} > 0 THEN ${itemEventsTable.delta} ELSE 0 END), 0)`,
      todayOut: sql<number>`COALESCE(SUM(CASE WHEN ${itemEventsTable.delta} < 0 THEN -${itemEventsTable.delta} ELSE 0 END), 0)`,
    })
    .from(itemEventsTable)
    .where(
      sql`${itemEventsTable.userId} = ${userId} AND ${itemEventsTable.type} <> 'move' AND ${itemEventsTable.createdAt} >= date_trunc('day', now())`,
    );

  const topCategories = await db
    .select({
      name: categoriesTable.name,
      value: sql<number>`COALESCE(SUM(COALESCE(${itemsTable.price}, 0) * ${itemsTable.quantity}), 0)`,
      itemCount: count(itemsTable.id),
    })
    .from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .where(
      sql`${itemsTable.userId} = ${userId} AND ${itemsTable.archived} = false`,
    )
    .groupBy(categoriesTable.name)
    .orderBy(
      desc(
        sql`COALESCE(SUM(COALESCE(${itemsTable.price}, 0) * ${itemsTable.quantity}), 0)`,
      ),
    )
    .limit(5);

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
  sixMonthsAgo.setDate(1);
  sixMonthsAgo.setHours(0, 0, 0, 0);
  const monthlyRows = await db
    .select({
      month: sql<string>`to_char(${itemEventsTable.createdAt}, 'YYYY-MM')`,
      in: sql<number>`COALESCE(SUM(CASE WHEN ${itemEventsTable.delta} > 0 THEN ${itemEventsTable.delta} ELSE 0 END), 0)`,
      out: sql<number>`COALESCE(SUM(CASE WHEN ${itemEventsTable.delta} < 0 THEN -${itemEventsTable.delta} ELSE 0 END), 0)`,
    })
    .from(itemEventsTable)
    .where(
      sql`${itemEventsTable.userId} = ${userId} AND ${itemEventsTable.type} <> 'move' AND ${itemEventsTable.createdAt} >= ${sixMonthsAgo.toISOString()}`,
    )
    .groupBy(sql`to_char(${itemEventsTable.createdAt}, 'YYYY-MM')`)
    .orderBy(sql`to_char(${itemEventsTable.createdAt}, 'YYYY-MM')`);

  res.json({
    totalItems: Number(itemStats?.totalItems ?? 0),
    totalCategories: Number(catStats?.totalCategories ?? 0),
    totalQuantity: Number(itemStats?.totalQuantity ?? 0),
    lowStockItems: Number(lowStockStats?.lowStockItems ?? 0),
    recentlyAdded: Number(recentStats?.recentlyAdded ?? 0),
    totalValue: Number(valueStats?.totalValue ?? 0),
    todayIn: Number(todayStats?.todayIn ?? 0),
    todayOut: Number(todayStats?.todayOut ?? 0),
    topCategories: topCategories.map((r) => ({
      name: r.name,
      value: Number(r.value),
      itemCount: Number(r.itemCount),
    })),
    monthlyMovement: monthlyRows.map((r) => ({
      month: r.month,
      in: Number(r.in),
      out: Number(r.out),
    })),
  });
});

router.get(
  "/dashboard/recent",
  requireAuth,
  async (req, res): Promise<void> => {
    const queryParsed = GetRecentItemsQueryParams.safeParse(req.query);
    const limit =
      queryParsed.success && queryParsed.data.limit
        ? queryParsed.data.limit
        : 10;

    const userId = req.session.userId!;

    const rows = await db
      .select({
        id: itemsTable.id,
        name: itemsTable.name,
        description: itemsTable.description,
        quantity: itemsTable.quantity,
        unit: itemsTable.unit,
        location: itemsTable.location,
        sku: itemsTable.sku,
        barcode: itemsTable.barcode,
        tags: itemsTable.tags,
        notes: itemsTable.notes,
        categoryId: itemsTable.categoryId,
        userId: itemsTable.userId,
        createdAt: itemsTable.createdAt,
        updatedAt: itemsTable.updatedAt,
        categoryName: categoriesTable.name,
      })
      .from(itemsTable)
      .leftJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
      .where(eq(itemsTable.userId, userId))
      .orderBy(desc(itemsTable.createdAt))
      .limit(limit);

    res.json(
      rows.map((r) => ({
        ...r,
        categoryName: r.categoryName ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    );
  },
);

router.get(
  "/dashboard/category-counts",
  requireAuth,
  async (req, res): Promise<void> => {
    const userId = req.session.userId!;

    const rows = await db
      .select({
        categoryId: categoriesTable.id,
        categoryName: categoriesTable.name,
        color: categoriesTable.color,
        itemCount: count(itemsTable.id),
      })
      .from(categoriesTable)
      .leftJoin(itemsTable, eq(itemsTable.categoryId, categoriesTable.id))
      .where(eq(categoriesTable.userId, userId))
      .groupBy(categoriesTable.id, categoriesTable.name, categoriesTable.color)
      .orderBy(desc(count(itemsTable.id)));

    res.json(
      rows.map((r) => ({
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        color: r.color,
        itemCount: Number(r.itemCount),
      })),
    );
  },
);

export default router;
