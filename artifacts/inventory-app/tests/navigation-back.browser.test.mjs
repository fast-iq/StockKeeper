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

// Регрессия бага «при возврате из карточки открывается список всех товаров,
// а не группа, в которой был»: фильтры (место/категория/поиск) живут в URL
// списка, стрелка «Назад» в карточке — реальный history.back, поэтому возврат
// восстанавливает ту же группу (и системный «назад» в APK — тоже).
test("back from an item card restores the filtered shelf, not all items", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const loc = await h.json(
    account.cookie,
    "/locations",
    { name: "Гараж" },
    201,
  );
  const itemIn = await h.json(
    account.cookie,
    "/items",
    { name: "Гаражный", quantity: 3, locationId: loc.id },
    201,
  );
  await h.json(
    account.cookie,
    "/items",
    { name: "Кладочный", quantity: 4 },
    201,
  );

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
    page.setDefaultTimeout(30000);
    // На мобильной ширине desktop-таблица рендерится скрытой копией —
    // проверяем только видимые ссылки.
    const link = (name) =>
      page.locator("main a:visible").filter({ hasText: name });
    await page.goto(`${origin}/inventory`);
    await expect(link("Кладочный")).toBeVisible();
    await expect(link("Гаражный")).toBeVisible();

    // Мобильная панель «Фильтр» -> место «Гараж»: выбор группы пишет её в URL.
    await page.getByRole("button", { name: "Фильтр" }).click();
    await page.getByRole("button", { name: /Гараж/ }).click();
    await page.waitForURL(/\/inventory\?locationId=\d+/);
    await expect(link("Кладочный")).toHaveCount(0);
    await expect(link("Гаражный")).toBeVisible();

    // Карточка -> стрелка «Назад к списку».
    await link("Гаражный").click();
    await page.waitForURL((u) => u.pathname === `/items/${itemIn.id}`);
    await page.getByRole("button", { name: "Назад к списку" }).click();
    await page.waitForURL(
      (u) =>
        u.pathname === "/inventory" &&
        u.searchParams.get("locationId") === String(loc.id),
    );
    await expect(link("Кладочный")).toHaveCount(0);
    await expect(link("Гаражный")).toBeVisible();

    // Системная «назад» (жест Android в APK) ведёт себя так же.
    await link("Гаражный").click();
    await page.waitForURL((u) => u.pathname === `/items/${itemIn.id}`);
    await page.goBack();
    await page.waitForURL(
      (u) => u.searchParams.get("locationId") === String(loc.id),
    );
    await expect(link("Кладочный")).toHaveCount(0);

    console.log("OK: back navigation restores the filtered shelf");
    assert.ok(loc.id > 0);
  } finally {
    await context.close();
  }
});
