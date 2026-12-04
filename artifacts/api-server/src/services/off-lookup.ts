// Ищем карточку товара в Open Food Facts по штрихкоду (фича «подстановка
// при скане»). Запросы идут через fetchValidated — тот же SSRF-гард, таймаут
// и лимит тела, что и у прокси поиска по источникам (инвариант 23).
import { SourceSearchError, fetchValidated } from "./source-search";

const OFF_BASE = "https://world.openfoodfacts.org/api/v2/product";

export type OffProductInfo = {
  name: string;
  brand: string | null;
  categories: string | null;
  quantity: string | null;
  photoUrl: string | null;
};

const BARCODE_RE = /^[0-9]{8,14}$/;

export function isValidBarcode(value: string): boolean {
  return BARCODE_RE.test(value);
}

// Возвращает null, когда штрихкод неизвестен OFF (не ошибка — товар просто
// не в базе). network/timeout пробрасываются как SourceSearchError.
export async function lookupOffProduct(
  barcode: string,
  fetchFn: typeof fetch = fetch,
): Promise<OffProductInfo | null> {
  if (!isValidBarcode(barcode)) {
    throw new SourceSearchError("network", "Invalid barcode");
  }
  const url = new URL(`${OFF_BASE}/${barcode}.json`);
  const { body } = await fetchValidated(url, fetchFn);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new SourceSearchError("network", "Open Food Facts returned bad JSON");
  }
  const data = parsed as {
    status?: number;
    product?: Record<string, unknown>;
  };
  const product = data.product;
  if (data.status !== 1 || !product) return null;

  const str = (value: unknown): string | null =>
    typeof value === "string" && value.trim()
      ? value.trim().slice(0, 300)
      : null;

  const name =
    str(product.product_name) ??
    str(product.product_name_ru) ??
    str(product.product_name_en) ??
    // Без названия запись бесполезна — считаем «не найдено».
    null;
  if (!name) return null;

  return {
    name,
    brand: str(product.brands),
    categories: str(product.categories),
    quantity: str(product.quantity),
    photoUrl:
      str(product.image_front_url) ??
      str(product.image_url) ??
      str(product.image_ingredients_url),
  };
}
