import { Router, type IRouter } from "express";
import {
  db,
  dataSourcesTable,
  itemsTable,
  itemPricesTable,
  shopsTable,
} from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod/v4";
import {
  CreateDataSourceBody,
  SearchDataSourcesBody,
  DeleteDataSourceParams,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { rateLimit } from "../middlewares/rate-limit";
import {
  searchDataSource,
  fetchImage,
  validateTemplateSyntax,
  assertPublicHttpUrl,
  SourceSearchError,
} from "../services/source-search";
import { shopKey } from "../services/price-selection";
import { recordItemEvent } from "../services/item-events";
import { getCachedPhoto, storeCachedPhoto } from "../services/photo-cache";

const router: IRouter = Router();

const BUILTIN_SOURCES: ReadonlyArray<{ name: string; urlTemplate: string }> = [
  {
    name: "Wildberries",
    urlTemplate:
      "https://www.wildberries.ru/catalog/0/search.aspx?search={sku}",
  },
  { name: "Ozon", urlTemplate: "https://www.ozon.ru/search/?text={sku}" },
  { name: "Авито", urlTemplate: "https://www.avito.ru/all?q={sku}" },
  {
    name: "Мегамаркет",
    urlTemplate: "https://megamarket.ru/search/?query={sku}",
  },
  {
    name: "Яндекс.Маркет",
    urlTemplate: "https://market.yandex.ru/search?text={sku}",
  },
  {
    name: "Крепика (krepika.ru)",
    urlTemplate: "https://krepika.ru/search/?query={sku}",
  },
];

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
}

function serialize(row: { createdAt: Date }) {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

async function listSources(userId: number) {
  return db
    .select()
    .from(dataSourcesTable)
    .where(eq(dataSourcesTable.userId, userId))
    .orderBy(asc(dataSourcesTable.id));
}

router.get("/data-sources", requireAuth, async (req, res) => {
  const userId = req.session.userId!;
  let rows = await listSources(userId);
  if (rows.length === 0) {
    await db
      .insert(dataSourcesTable)
      .values(BUILTIN_SOURCES.map((source) => ({ ...source, userId })))
      .onConflictDoNothing({
        target: [dataSourcesTable.userId, dataSourcesTable.name],
      });
    rows = await listSources(userId);
  }
  res.json(rows.map(serialize));
});

router.post("/data-sources", requireAuth, async (req, res) => {
  const parsed = CreateDataSourceBody.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Name (1-60) and URL template (10-500) are required" });
    return;
  }
  try {
    validateTemplateSyntax(parsed.data.urlTemplate);
  } catch (error) {
    if (error instanceof SourceSearchError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
  const userId = req.session.userId!;
  try {
    const [row] = await db
      .insert(dataSourcesTable)
      .values({
        userId,
        name: parsed.data.name,
        urlTemplate: parsed.data.urlTemplate,
      })
      .returning();
    res.status(201).json(serialize(row!));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "A source with this name already exists" });
      return;
    }
    throw error;
  }
});

router.post(
  "/data-sources/search",
  requireAuth,
  rateLimit({
    name: "source-search",
    windowMs: 60_000,
    max: 30,
    key: (req) => String(req.session.userId ?? req.ip ?? "unknown"),
  }),
  async (req, res) => {
    const parsed = SearchDataSourcesBody.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "sourceId and query (1-100) are required" });
      return;
    }
    const userId = req.session.userId!;
    const [source] = await db
      .select()
      .from(dataSourcesTable)
      .where(
        and(
          eq(dataSourcesTable.id, parsed.data.sourceId),
          eq(dataSourcesTable.userId, userId),
        ),
      );
    if (!source) {
      res.status(404).json({ error: "Source not found" });
      return;
    }
    try {
      const outcome = await searchDataSource(
        source.urlTemplate,
        parsed.data.query,
      );
      res.json(outcome);
    } catch (error) {
      if (error instanceof SourceSearchError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
  },
);

// Image proxy for item photos: upstream catalogues hotlink-protect their
// images, so browsers must not fetch photoUrl directly. SSRF guard and size
// limits come from fetchImage; the response inherits the global no-store.
router.get(
  "/data-sources/photo",
  requireAuth,
  rateLimit({
    name: "source-photo",
    windowMs: 60_000,
    max: 300,
    key: (req) => String(req.session.userId ?? req.ip ?? "unknown"),
  }),
  async (req, res) => {
    const raw = typeof req.query.url === "string" ? req.query.url : "";
    if (!raw || raw.length > 2000) {
      res.status(400).json({ error: "url query parameter is required" });
      return;
    }
    try {
      const cached = await getCachedPhoto(raw);
      if (cached) {
        res.setHeader("Content-Type", cached.contentType);
        return res.status(200).end(cached.body);
      }
      const { contentType, body } = await fetchImage(raw);
      await storeCachedPhoto(raw, body, contentType);
      res.setHeader("Content-Type", contentType);
      res.status(200).end(Buffer.from(body));
    } catch (error) {
      if (error instanceof SourceSearchError) {
        if (
          error.code === "blocked" ||
          error.code === "invalid-url" ||
          error.code === "bad-template"
        ) {
          res.status(400).json({ error: error.message });
          return;
        }
        if (error.code === "bad-format") {
          res.status(415).json({ error: error.message });
          return;
        }
        res.status(502).json({ error: error.message });
        return;
      }
      throw error;
    }
    return;
  },
);

router.delete("/data-sources/:id", requireAuth, async (req, res) => {
  const parsed = DeleteDataSourceParams.safeParse(req.params);
  if (
    !parsed.success ||
    !Number.isInteger(parsed.data.id) ||
    parsed.data.id < 1 ||
    parsed.data.id > 2147483647
  ) {
    res.status(400).json({ error: "Invalid source ID" });
    return;
  }
  const [row] = await db
    .delete(dataSourcesTable)
    .where(
      and(
        eq(dataSourcesTable.id, parsed.data.id),
        eq(dataSourcesTable.userId, req.session.userId!),
      ),
    )
    .returning({ id: dataSourcesTable.id });
  if (!row) {
    res.status(404).json({ error: "Source not found" });
    return;
  }
  res.sendStatus(204);
});

// Фича 5: «обновить из источника» — сервер ищет товар по SKU/штрихкоду/
// названию через выбранный источник, обновляет цену (плюс точка в историю цен,
// магазин = имя источника, и событие price) и ДОПОЛНЯЕТ пустые поля карточки
// (фото, ссылка на товар) из найденного результата. Непустые поля НЕ
// перезаписываются — единственное поле, которое меняется всегда, это цена.
router.post(
  "/items/:id/refresh-price",
  requireAuth,
  rateLimit({
    name: "refresh-price",
    windowMs: 60_000,
    max: 30,
    key: (req) => String(req.session.userId ?? req.ip ?? "unknown"),
  }),
  async (req, res) => {
    const idParsed = z.coerce
      .number()
      .int()
      .positive()
      .safeParse(req.params.id);
    const body = z
      .object({ sourceId: z.number().int().positive() })
      .safeParse(req.body);
    if (!idParsed.success || !body.success) {
      res.status(400).json({ error: "Invalid item or source id" });
      return;
    }
    const userId = req.session.userId!;
    const [item] = await db
      .select({
        id: itemsTable.id,
        name: itemsTable.name,
        sku: itemsTable.sku,
        barcode: itemsTable.barcode,
        price: itemsTable.price,
        photoUrl: itemsTable.photoUrl,
        notes: itemsTable.notes,
      })
      .from(itemsTable)
      .where(
        and(eq(itemsTable.id, idParsed.data), eq(itemsTable.userId, userId)),
      );
    if (!item) {
      res.status(404).json({ error: "Item not found" });
      return;
    }
    const [source] = await db
      .select()
      .from(dataSourcesTable)
      .where(
        and(
          eq(dataSourcesTable.id, body.data.sourceId),
          eq(dataSourcesTable.userId, userId),
        ),
      );
    if (!source) {
      res.status(404).json({ error: "Source not found" });
      return;
    }
    const query =
      item.sku?.trim() || item.barcode?.trim() || item.name?.trim() || "";
    if (!query) {
      res.status(400).json({ error: "Item has no SKU, barcode or name" });
      return;
    }
    let outcome;
    try {
      outcome = await searchDataSource(source.urlTemplate, query);
    } catch (error) {
      if (error instanceof SourceSearchError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
    const priceHit = outcome.results.find(
      (r) => r.price != null && r.price > 0,
    );
    // Пустые поля карточки дополняем из источника; непустые не трогаем.
    // Фото и ссылку берём из ПЕРВОГО результата, где они есть: строка,
    // отдавшая цену, может быть без картинки (у каталогов отложенные фото),
    // а фото — в другой строке выдачи.
    const filled: string[] = [];
    const enrich: { photoUrl?: string; notes?: string } = {};
    if (!item.photoUrl?.trim()) {
      const imageHit = outcome.results.find((r) => r.imageUrl);
      if (imageHit?.imageUrl) {
        try {
          // В БД не попадают приватные/служебные адреса — тот же SSRF-гард,
          // что и у поиска (инвариант 23); фото отдаётся через photo-прокси.
          enrich.photoUrl = (await assertPublicHttpUrl(imageHit.imageUrl)).href;
          filled.push("photoUrl");
        } catch {
          /* недоступный/приватный URL картинки — пропускаем, не ошибка поиска */
        }
      }
    }
    if (!item.notes?.trim()) {
      const linkHit = priceHit?.url
        ? priceHit
        : outcome.results.find((r) => r.url);
      if (linkHit?.url) {
        try {
          enrich.notes = (await assertPublicHttpUrl(linkHit.url)).href;
          filled.push("notes");
        } catch {
          /* то же: ссылку не сохраняем, остальное обновляем */
        }
      }
    }
    if (!priceHit && filled.length === 0) {
      res.json({
        updated: false,
        sourceError: outcome.sourceError ?? "no-price",
        results: outcome.results.slice(0, 5),
      });
      return;
    }
    // Магазин с именем источника (создаётся при первой загрузке цены).
    const nameKey = shopKey(source.name);
    let [shop] = await db
      .select({ id: shopsTable.id })
      .from(shopsTable)
      .where(
        and(eq(shopsTable.userId, userId), eq(shopsTable.nameKey, nameKey)),
      );
    if (!shop) {
      await db
        .insert(shopsTable)
        .values({ userId, nameKey, name: source.name })
        .onConflictDoNothing({
          target: [shopsTable.userId, shopsTable.nameKey],
        });
      [shop] = await db
        .select({ id: shopsTable.id })
        .from(shopsTable)
        .where(
          and(eq(shopsTable.userId, userId), eq(shopsTable.nameKey, nameKey)),
        );
    }
    const today = new Date().toISOString().slice(0, 10);
    if (shop && priceHit?.price != null) {
      // Одна точка на (товар, магазин, дата): повторное нажатие не плодит дубли.
      const [existing] = await db
        .select({ id: itemPricesTable.id, price: itemPricesTable.price })
        .from(itemPricesTable)
        .where(
          and(
            eq(itemPricesTable.itemId, item.id),
            eq(itemPricesTable.shopId, shop.id),
            eq(itemPricesTable.priceDate, today),
          ),
        );
      if (!existing) {
        await db.insert(itemPricesTable).values({
          userId,
          itemId: item.id,
          shopId: shop.id,
          price: priceHit.price,
          priceDate: today,
        });
      }
    }
    await db
      .update(itemsTable)
      .set({
        ...(priceHit?.price != null ? { price: priceHit.price } : {}),
        ...enrich,
      })
      .where(and(eq(itemsTable.id, item.id), eq(itemsTable.userId, userId)));
    if (priceHit?.price != null) {
      await recordItemEvent(userId, item.id, "price", {
        price: priceHit.price,
      });
    }
    res.json({
      updated: priceHit?.price != null,
      ...(priceHit?.price != null
        ? { price: priceHit.price, shopName: source.name, url: priceHit.url }
        : {}),
      ...(filled.length ? { filled, ...enrich } : {}),
    });
  },
);

export default router;
