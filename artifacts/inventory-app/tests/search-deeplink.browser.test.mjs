import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { browserHarness } from "./helpers/browser-harness.mjs";

let harness;
before(async () => {
  harness = await browserHarness();
});
after(async () => {
  if (harness) await harness.close();
});

// Регрессия deep-link поиска с главного экрана: строка «Поиск…» и камера
// на дашборде ведут на /inventory?search= / ?barcode=; страница склада
// подхватывает параметры при монтировании (barcode = тот же путь, что скан:
// фильтр + панель быстрого +/-).
test("dashboard search and barcode deep-link filter the inventory list", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const post = (path, body) => h.json(account.cookie, path, body, 201);
  await post("/items", {
    name: "Болт М3",
    quantity: 5,
    barcode: "4600000000017",
  });
  await post("/items", { name: "Гайка М3", quantity: 2 });

  const context = await browser.newContext({
    locale: "ru-RU",
    viewport: { width: 390, height: 844 },
  });
  try {
    const [name, ...value] = account.cookie.split("=");
    await context.addCookies([
      {
        name,
        value: value.join("="),
        url: origin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();

    // Поиск с главного экрана → отфильтрованный список склада.
    await page.goto(`${origin}/dashboard`);
    await page.getByTestId("dashboard-search").fill("Болт");
    await page.getByTestId("dashboard-search").press("Enter");
    await expect(page).toHaveURL(/\/inventory\?search=/);
    await expect(page.getByTestId("dashboard-search")).toHaveCount(0);
    const searchInput = page.locator("input[aria-label]").first();
    await expect(searchInput).toHaveValue("Болт");
    await expect(page.getByRole("link", { name: "Болт М3" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Гайка М3" })).toHaveCount(0);

    // Скан (deep-link эквивалент нативного ML Kit-сканера APK) → панель
    // быстрого +/- у найденного товара.
    await page.goto(`${origin}/inventory?barcode=4600000000017`);
    await expect(page.getByTestId("scan-quick-bar")).toBeVisible();
    await expect(page.getByTestId("scan-bar-name")).toHaveText("Болт М3");
    const qty = await h.json(
      account.cookie,
      "/items?search=4600000000017",
      undefined,
      200,
      "GET",
    );
    assert.equal(qty.length, 1);
    assert.equal(qty[0].name, "Болт М3");
  } finally {
    await context.close();
  }
});
