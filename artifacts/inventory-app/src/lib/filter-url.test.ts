// FE-тесты фильтра URL-сид (см. план в TECH_SPEC).
import { describe, expect, it } from "vitest";
import { filtersToQueryString, seedFiltersFromUrl } from "@/lib/filter-url";

describe("seedFiltersFromUrl", () => {
  it("пустая строка — пустые фильтры", () => {
    expect(seedFiltersFromUrl("")).toEqual({});
  });

  it("место и категория сеются числами > 0, мусор игнорируется", () => {
    expect(seedFiltersFromUrl("?locationId=7&categoryId=3")).toEqual({
      locationId: 7,
      categoryId: 3,
    });
    expect(seedFiltersFromUrl("?locationId=abc&categoryId=0")).toEqual({});
    expect(seedFiltersFromUrl("?locationId=1.5")).toEqual({});
  });

  it("barcode = реальный скан: идёт и в search тоже", () => {
    expect(seedFiltersFromUrl("?barcode=4600123000008")).toEqual({
      barcode: "4600123000008",
      search: "4600123000008",
    });
  });

  it("barcode приоритетнее search, но фильтры места/категории сохраняет", () => {
    expect(
      seedFiltersFromUrl("?search=болт&barcode=4600&locationId=2"),
    ).toEqual({
      locationId: 2,
      barcode: "4600",
      search: "4600",
    });
  });

  it("обычный search", () => {
    expect(seedFiltersFromUrl("?search=%D0%B1%D0%BE%D0%BB%D1%82")).toEqual({
      search: "болт",
    });
  });
});

describe("filtersToQueryString", () => {
  it("пустые фильтры — пустая строка", () => {
    expect(filtersToQueryString({})).toBe("");
    expect(filtersToQueryString({ locationId: undefined, search: "" })).toBe(
      "",
    );
  });

  it("round-trip с посевом (кроме barcode: он сеется ещё и в search)", () => {
    const qs = filtersToQueryString({
      locationId: 5,
      categoryId: 9,
      search: "гаечный",
    });
    expect(
      seedFiltersFromUrl(qs).locationId === 5 &&
        seedFiltersFromUrl(qs).categoryId === 9 &&
        seedFiltersFromUrl(qs).search === "гаечный",
    ).toBe(true);
  });

  it("стабильный порядок ключей (URL сравнивается строкой)", () => {
    const qs = filtersToQueryString({
      barcode: "4600",
      search: "4600",
      categoryId: 1,
      locationId: 2,
    });
    expect(qs).toBe("locationId=2&categoryId=1&search=4600&barcode=4600");
  });
});
