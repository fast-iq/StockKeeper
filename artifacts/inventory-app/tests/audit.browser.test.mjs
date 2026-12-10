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

// Регрессия режима инвентаризации: чек-лист места, «Есть» + правка количества
// через /adjust (событие в журнале с причиной), «Нет» вешает спец-тег,
// на следующем обходе «Есть» снимает его. Тег — фиксированная строка
// «нет на месте» (данные, не перевод); в списке виден чипом.
test("audit mode: checklist, qty via adjust with reason, missing tag add/remove", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const post = (path, body) => h.json(account.cookie, path, body, 201);
  const get = (path) => h.json(account.cookie, path, undefined, 200, "GET");
  const loc = await post("/locations", { name: "Гараж" });
  const itemA = await post("/items", {
    name: "Болт М3",
    quantity: 5,
    locationId: loc.id,
  });
  const itemB = await post("/items", {
    name: "Гайка М3",
    quantity: 2,
    locationId: loc.id,
  });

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
    await page.goto(`${origin}/inventory`);

    // Включаем режим, выбираем место — список стал чек-листом.
    await page.getByTestId("button-toggle-audit").click();
    await page.getByTestId("audit-bar").waitFor();
    await page.locator("select").selectOption(String(loc.id));
    await expect(page.getByTestId(`audit-row-${itemA.id}`)).toBeVisible();
    await expect(page.getByTestId(`audit-row-${itemB.id}`)).toBeVisible();

    // «Есть» + правка количества 5 → 7.
    await page.getByTestId(`audit-found-${itemA.id}`).click();
    await page.getByTestId(`audit-qty-${itemA.id}`).fill("7");
    await page.getByTestId(`audit-qty-save-${itemA.id}`).click();
    await expect(page.getByTestId("audit-progress")).toContainText(
      "Проверено 1 из 2",
    );

    // «Нет» — второму товару навешивается спец-тег.
    await page.getByTestId(`audit-missing-${itemB.id}`).click();
    await expect(page.getByTestId("audit-progress")).toContainText("нет: 1");

    const A = await get(`/items/${itemA.id}`);
    assert.equal(A.quantity, 7, "quantity applied via /adjust");
    const eventsRaw = await get(`/item-events?itemId=${itemA.id}&limit=20`);
    const events = Array.isArray(eventsRaw) ? eventsRaw : eventsRaw.items;
    assert.ok(
      events.some(
        (e) =>
          ["in", "out", "adjust"].includes(e.type) &&
          (e.reason || "").includes("Инвентариз") &&
          e.quantityAfter === 7,
      ),
      `journal has adjust event with audit reason: ${JSON.stringify(events)}`,
    );
    let B = await get(`/items/${itemB.id}`);
    assert.ok(
      (B.tags || "").includes("нет на месте"),
      `missing tag stored: ${B.tags}`,
    );

    // Завершили — чек-лист свёрнут, тег виден чипом в обычном списке.
    await page.getByTestId("audit-finish").click();
    await expect(page.getByTestId("audit-bar")).toHaveCount(0);
    // Тег «нет на месте» виден чипом в обычном списке.
    await expect(
      page.locator("article").getByText("нет на месте"),
    ).toBeVisible();

    // Следующий обход: нашли гайку — тег снимается.
    await page.getByTestId("button-toggle-audit").click();
    await page.locator("select").selectOption(String(loc.id));
    await page.getByTestId(`audit-found-${itemB.id}`).click();
    // Отметка ставится только после успешной записи тега — ждём её, потом сверяем БД.
    await expect(page.getByTestId("audit-progress")).toContainText(
      "Проверено 1 из 2",
    );
    B = await get(`/items/${itemB.id}`);
    assert.ok(
      !(B.tags || "").includes("нет на месте"),
      `tag removed on found: ${B.tags}`,
    );
  } finally {
    await context.close();
  }
});
