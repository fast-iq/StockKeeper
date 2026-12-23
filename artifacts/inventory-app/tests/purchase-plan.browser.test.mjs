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

// Регрессия плана закупок: дефицит по minQuantity и по расходу журнала,
// перемещение того же продукта (name+sku) из места с излишком, добавление
// в корзину из плана (повтор — +N к позиции, без дублей).
test("purchase plan: min-quantity and usage deficits, move from surplus, cart add", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const garage = await h.json(
    account.cookie,
    "/locations",
    { name: "Гараж" },
    201,
  );
  const closet = await h.json(
    account.cookie,
    "/locations",
    { name: "Клад" },
    201,
  );
  const donor = await h.json(
    account.cookie,
    "/items",
    { name: "Шурупы4х40", quantity: 30, minQuantity: 5, locationId: garage.id },
    201,
  );
  const deficit = await h.json(
    account.cookie,
    "/items",
    { name: "Шурупы4х40", quantity: 1, minQuantity: 10, locationId: closet.id },
    201,
  );
  const gloves = await h.json(
    account.cookie,
    "/items",
    { name: "Перчатки", quantity: 2, minQuantity: 6 },
    201,
  );
  const tape = await h.json(
    account.cookie,
    "/items",
    { name: "Скотч", quantity: 20 },
    201,
  );
  await h.json(
    account.cookie,
    `/items/${tape.id}/adjust`,
    { delta: -20, reason: "расход" },
    200,
  );

  // API-контракт плана.
  const plan = await h.json(
    account.cookie,
    "/purchase-plan",
    undefined,
    200,
    "GET",
  );
  const byId = new Map(plan.items.map((r) => [r.itemId, r]));
  assert.equal(
    byId.has(donor.id),
    false,
    "донор с излишком сам не попадает в план",
  );
  const dRow = byId.get(deficit.id);
  assert.ok(dRow, "дефицит в Кладу есть в плане");
  assert.equal(dRow.move?.quantity, 9);
  assert.equal(dRow.move?.fromItemId, donor.id);
  assert.equal(dRow.suggestBuy, 0, "дефицит полностью закрыт перемещением");
  assert.equal(byId.get(gloves.id)?.suggestBuy, 4, "min 6 - остаток 2");
  assert.equal(byId.get(tape.id)?.suggestBuy, 7, "прогноз ceil(20/90*30)=7");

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

    await page.goto(`${origin}/shopping-list`);
    await page.getByTestId(`plan-row-${deficit.id}`).waitFor();
    await expect(page.getByTestId(`plan-row-${gloves.id}`)).toBeVisible();

    // Покупка: клик добавляет в корзину, повтор наращивает позицию.
    await page.getByTestId(`plan-buy-${gloves.id}`).click();
    await expect
      .poll(async () => {
        const c = await h.json(
          account.cookie,
          "/shopping-list",
          undefined,
          200,
          "GET",
        );
        return c.find((e) => e.itemId === gloves.id)?.quantity ?? 0;
      })
      .toBe(4);
    await page.getByTestId(`plan-buy-${gloves.id}`).click();
    // Ждём коммита PATCH на сервере (мгновенный GET читал бы in-flight).
    await expect
      .poll(async () => {
        const c = await h.json(
          account.cookie,
          "/shopping-list",
          undefined,
          200,
          "GET",
        );
        const rows = c.filter((e) => e.itemId === gloves.id);
        assert.equal(rows.length, 1, "повторный клик не создаёт дубль позиции");
        return rows[0]?.quantity ?? 0;
      })
      .toBe(8);
    const cart = await h.json(
      account.cookie,
      "/shopping-list",
      undefined,
      200,
      "GET",
    );
    const entry = cart.find((e) => e.itemId === gloves.id);
    assert.equal(entry?.quantity, 8, "повторный клик: 4+4 в одной позиции");

    // Перемещение из места с излишком.
    await page.getByTestId(`plan-move-${deficit.id}`).click();
    await expect(
      page.getByText("9 перемещено из «Гараж»").first(),
    ).toBeVisible();
    const afterDonor = await h.json(
      account.cookie,
      `/items/${donor.id}`,
      undefined,
      200,
      "GET",
    );
    const afterDeficit = await h.json(
      account.cookie,
      `/items/${deficit.id}`,
      undefined,
      200,
      "GET",
    );
    assert.equal(afterDonor.quantity, 21);
    assert.equal(afterDeficit.quantity, 10);
    // После перемещения карточка больше не дефицитна — план её теряет.
    await expect(page.getByTestId(`plan-row-${deficit.id}`)).toHaveCount(0);

    console.log("OK: purchase plan works");
  } finally {
    await context.close();
  }
});
