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

// Регрессия сессий инвентаризации: старт/отметки/завершение обхода,
// сводка в истории, одна активная сессия (409), перезапись повторной
// отметки того же товара (unique по session+item).
test("audit sessions: record checks, finish, history, single-active rule", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  const loc = await h.json(
    account.cookie,
    "/locations",
    { name: "Гараж" },
    201,
  );
  const itemA = await h.json(
    account.cookie,
    "/items",
    { name: "БолтыСессия", quantity: 5, locationId: loc.id },
    201,
  );
  const itemB = await h.json(
    account.cookie,
    "/items",
    { name: "МаслоСессия", quantity: 2, locationId: loc.id },
    201,
  );
  const itemC = await h.json(
    account.cookie,
    "/items",
    { name: "ФлягаСессия", quantity: 1, locationId: loc.id },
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

    await page.goto(`${origin}/inventory`);
    await page.getByTestId("button-toggle-audit").click();
    await page.getByTestId("audit-bar").waitFor();
    await page.locator("select").selectOption(String(loc.id));
    await expect(page.getByTestId(`audit-row-${itemA.id}`)).toBeVisible();

    // Старт сессии и отметки.
    await page.getByRole("button", { name: "Начать сессию" }).click();
    await expect(page.getByTestId("audit-session-active")).toBeVisible();
    await page.getByTestId(`audit-found-${itemA.id}`).click();
    await page.getByTestId(`audit-missing-${itemB.id}`).click();

    // Завершение: тост со сводкой, активная сессия снята.
    await page.getByRole("button", { name: "Завершить сессию" }).click();
    // Тост = заголовок-div + sr-only aria-live span с тем же текстом —
    // getByText резолвит оба (strict violation), берём первый.
    await expect(
      page.getByText("Обход завершён: проверено 2").first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Начать сессию" }),
    ).toBeVisible();

    // История: сводка и состав сессии.
    await page.getByRole("button", { name: "История обходов" }).click();
    await expect(page.getByTestId("audit-history-list")).toContainText(
      "проверено 2",
    );
    await page.getByTestId("audit-history-list").getByText("Гараж").click();
    await expect(page.getByText("БолтыСессия")).toBeVisible();
    await expect(page.getByText("МаслоСессия")).toBeVisible();
    const list = await h.json(
      account.cookie,
      "/audit-sessions",
      undefined,
      200,
      "GET",
    );
    assert.equal(list.length, 1);
    assert.equal(list[0].checked, 2);
    assert.equal(list[0].found, 1);
    assert.equal(list[0].missing, 1);
    assert.equal(list[0].locationName, "Гараж");
    const detail = await h.json(
      account.cookie,
      `/audit-sessions/${list[0].id}`,
      undefined,
      200,
      "GET",
    );
    assert.equal(detail.entries.length, 2);

    // Дифф «ожидаемое/найденное»: ФлягаСессия в месте, но не отмечена →
    // unchecked; CSV-экспорт отдает сводку с этой строкой и BOM для Excel.
    assert.equal(detail.diff?.unchecked.length, 1);
    assert.equal(detail.diff?.unchecked[0].name, "ФлягаСессия");
    assert.equal(detail.diff?.unchecked[0].id, itemC.id);
    assert.equal(detail.diff?.foundInPlace, 1);
    await expect(page.getByTestId("audit-diff-unchecked")).toBeVisible();
    await expect(page.getByTestId("audit-export-csv")).toBeVisible();
    const csvRes = await fetch(
      `${origin}/api/audit-sessions/${list[0].id}/export`,
      { headers: { cookie: account.cookie } },
    );
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get("content-type") ?? "", /text\/csv/);
    // fetch().text() срезает BOM при декодировании — проверяем сырые байты.
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    const csv = new TextDecoder().decode(csvBytes);
    assert.deepEqual(
      [...csvBytes.slice(0, 3)],
      [0xef, 0xbb, 0xbf],
      "BOM для Excel",
    );
    assert.ok(csv.includes("ФлягаСессия,не проверено"));
    assert.ok(csv.includes("БолтыСессия,найден,5"));
    assert.ok(csv.includes("МаслоСессия,нет на месте"));
    // Чужая сессия недоступна (owner-scope).
    const other = await h.account();
    await h.json(
      other.cookie,
      `/audit-sessions/${list[0].id}/export`,
      undefined,
      404,
      "GET",
    );

    // Новая сессия: вторая попытка старта — 409; повторная отметка
    // того же товара перезаписывает результат.
    const s2 = await h.json(
      account.cookie,
      "/audit-sessions",
      { locationId: loc.id },
      201,
    );
    await h.json(account.cookie, "/audit-sessions", {}, 409);
    await h.json(
      account.cookie,
      "/audit-sessions/current/entry",
      { itemId: itemA.id, result: "missing" },
      200,
    );
    await h.json(
      account.cookie,
      "/audit-sessions/current/entry",
      { itemId: itemA.id, result: "found", quantity: 5 },
      200,
    );
    const d2 = await h.json(
      account.cookie,
      `/audit-sessions/${s2.id}`,
      undefined,
      200,
      "GET",
    );
    assert.equal(d2.entries.length, 1, "повтор не дублирует отметку");
    assert.equal(d2.entries[0].result, "found");
    assert.equal(d2.entries[0].quantity, 5);

    console.log("OK: audit sessions work");
  } finally {
    await context.close();
  }
});
