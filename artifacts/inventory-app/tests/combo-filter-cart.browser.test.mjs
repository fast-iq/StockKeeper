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

// Регрессия двух фич: (1) категория и склад выбираются ОДНОВРЕМЕННО
// («болты в гараже»), снимаются независимо; (2) «корзина» — добавление из
// списка в список покупок, повторный клик наращивает количество, а не
// дублирует, и в навигации виден счётчик.
test("combined category+shelf filter and add-to-cart from the list", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const cat = await h.json(
    account.cookie,
    "/categories",
    { name: "Крепёж" },
    201,
  );
  const loc = await h.json(
    account.cookie,
    "/locations",
    { name: "Гараж" },
    201,
  );
  const both = await h.json(
    account.cookie,
    "/items",
    {
      name: "БолтыГараж",
      quantity: 10,
      categoryId: cat.id,
      locationId: loc.id,
    },
    201,
  );
  await h.json(
    account.cookie,
    "/items",
    { name: "БолтыБезГаража", quantity: 5, categoryId: cat.id },
    201,
  );
  const onlyLoc = await h.json(
    account.cookie,
    "/items",
    { name: "МоторноеМасло", quantity: 2, locationId: loc.id },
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
    const link = (name) =>
      page.locator("main a:visible").filter({ hasText: name });
    const openFilters = async () => {
      await page.getByRole("button", { name: "Фильтр", exact: true }).click();
    };

    await page.goto(`${origin}/inventory`);
    await expect(link("БолтыГараж")).toBeVisible();

    // Категория + склад одновременно.
    await openFilters();
    await page.getByRole("dialog").getByText("Крепёж").first().click();
    await openFilters();
    await page.getByRole("button", { name: /^Гараж/ }).click();
    await page.waitForURL(
      (u) =>
        u.searchParams.get("categoryId") === String(cat.id) &&
        u.searchParams.get("locationId") === String(loc.id),
    );
    await expect(link("БолтыГараж")).toBeVisible();
    await expect(link("БолтыБезГаража")).toHaveCount(0);
    await expect(link("МоторноеМасло")).toHaveCount(0);

    // Снятие чипа категории оставляет склад выбранным.
    await page
      .getByTestId("filter-chips")
      .getByRole("button", { name: /Крепёж/ })
      .click();
    await page.waitForURL(
      (u) =>
        !u.searchParams.has("categoryId") &&
        u.searchParams.get("locationId") === String(loc.id),
    );
    await expect(link("МоторноеМасло")).toBeVisible();
    await expect(link("БолтыБезГаража")).toHaveCount(0);

    // Корзина: клик из строки добавляет позицию, повторный клик = +1.
    const cartBtn = page.locator(
      `[data-testid="add-to-cart-${onlyLoc.id}"]:visible`,
    );
    await cartBtn.click();
    await expect(page.locator('a[href="/shopping-list"]').last()).toContainText(
      "1",
    );
    await cartBtn.click();
    // Навигация считает ПОЗИЦИИ корзины; количество — на значке самой кнопки.
    await expect(page.locator('a[href="/shopping-list"]').last()).toContainText(
      "1",
    );
    await expect(cartBtn).toContainText("2");
    const cart = await h.json(
      account.cookie,
      "/shopping-list",
      undefined,
      200,
      "GET",
    );
    assert.equal(cart.length, 1, "повторный клик не дублирует запись");
    assert.equal(cart[0].itemId, onlyLoc.id);
    assert.equal(cart[0].quantity, 2);
    assert.equal(cart[0].name, "МоторноеМасло");

    console.log("OK: combo filter + cart counter work");
    assert.ok(both.id > 0);
  } finally {
    await context.close();
  }
});
