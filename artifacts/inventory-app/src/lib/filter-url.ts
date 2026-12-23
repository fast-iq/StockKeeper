// Фильтры списка живут в URL (см. inventory.tsx): «назад»/перезагрузка/
// ссылка возвращают ровно ту группу. Чистые функции посея/сериализации —
// здесь, чтобы их можно было тестировать без монтирования страницы.

export type ListFilters = {
  locationId?: number;
  categoryId?: number;
  search?: string | null;
  barcode?: string | null;
};

// Посев из query-строки: невалидные/нулевые id игнорируются, barcode
// приоритетнее search (он «как реальный скан») и не отбрасывает фильтры
// места/категории — их сеет сам вызывающий код отдельно.
export function seedFiltersFromUrl(search: string): ListFilters {
  const p = new URLSearchParams(search);
  const out: ListFilters = {};
  const loc = Number(p.get("locationId"));
  if (Number.isInteger(loc) && loc > 0) out.locationId = loc;
  const cat = Number(p.get("categoryId"));
  if (Number.isInteger(cat) && cat > 0) out.categoryId = cat;
  const code = p.get("barcode");
  if (code) {
    out.barcode = code;
    out.search = code;
    return out;
  }
  const q = p.get("search");
  if (q) out.search = q;
  return out;
}

// Сериализация фильтров в query (порядок ключей стабилен — URL сравнивается
// строкой в эффекте replaceState).
export function filtersToQueryString(f: ListFilters): string {
  const p = new URLSearchParams();
  if (f.locationId != null) p.set("locationId", String(f.locationId));
  if (f.categoryId != null) p.set("categoryId", String(f.categoryId));
  if (f.search) p.set("search", f.search);
  if (f.barcode) p.set("barcode", f.barcode);
  return p.toString();
}
