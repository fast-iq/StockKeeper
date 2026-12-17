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

// Регрессия бага «Ссылка на Фото (URL) при обновлении из источника не
// обновляется, если пустая»: когда сервер пополняет карточку (photoUrl/notes
// в «Обновить из источника»), свежие значения должны попадать в поля формы.
// Раньше фото-поле инициализировалось ровно один раз (initRef): поле
// оставалось пустым — и ближайшее «Сохранить» затираело заполненную ссылку.
// Внешний источник в тесте не нужен: PATCH симулирует запись сервера, а клик
// по оценке обновляет кэш карточки свежим item (тот же путь кэша, что
// инвалидация после «Обновить из источника»).
test("card form adopts server-side photoUrl/notes and save does not wipe them", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const item = await h.json(
    account.cookie,
    "/items",
    { name: "Фон", quantity: 1 },
    201,
  );
  assert.equal(item.photoUrl, null);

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
    await page.goto(`${origin}/items/${item.id}`);
    await expect(page.locator("#photoUrl")).toHaveValue("");

    // «Сервер» записал фото и ссылку (эквивалент обогащения из источника).
    const photoUrl = "https://example.com/img/foto.jpg";
    const notes = "https://example.com/item/1/";
    await page.evaluate(
      async ({ id, photoUrl, notes }) => {
        const res = await fetch(`/api/items/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ photoUrl, notes }),
        });
        if (!res.ok) throw new Error(`PATCH ${res.status}`);
      },
      { id: item.id, photoUrl, notes },
    );

    // Любое мутационное действие на карточке обновляет кэш свежим item —
    // поле должно подхватить пополненное, не затирая локальный ввод.
    await page.getByRole("button", { name: "Плохо" }).click();
    await expect(page.locator("#photoUrl")).toHaveValue(photoUrl);
    await expect(page.locator("#notes")).toHaveValue(notes);

    // «Сохранить изменения» с непустыми полями не должно их затирать.
    const patched = page
      .waitForResponse(
        (r) =>
          r.url().includes(`/api/items/${item.id}`) &&
          r.request().method() === "PATCH",
        { timeout: 10_000 },
      )
      .catch(() => null);
    await page
      .getByRole("button", { name: "Сохранить изменения", exact: true })
      .first()
      .click();
    assert.ok((await patched) !== null, "save did not PATCH the item");
    await new Promise((r) => setTimeout(r, 1000));
    const after = await h.json(
      account.cookie,
      `/items/${item.id}`,
      undefined,
      200,
      "GET",
    );
    assert.equal(after.photoUrl, photoUrl);
    assert.equal(after.notes, notes);
  } finally {
    await context.close();
  }
});
