import { test, before, after } from "node:test";
import { expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { browserHarness } from "./helpers/browser-harness.mjs";

let harness;
before(async () => {
  harness = await browserHarness();
});
after(async () => {
  if (harness) await harness.close();
});

// Регрессия «штрихкод с фото»: файл из галереи декодируется zxing'ом
// (тот же путь и в WebView APK), код обрабатывается как обычный скан —
// список фильтруется и открывается скан-режим на точном совпадении.
// Фикстура: tests/fixtures/ean13-4600123000008.png (EAN-13 4600123000008).
test("barcode photo from gallery filters the list like a camera scan", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();
  await h.json(
    account.cookie,
    "/items",
    { name: "ШтуцерФото", quantity: 4, barcode: "4600123000008" },
    201,
  );
  await h.json(
    account.cookie,
    "/items",
    { name: "ДругойТовар", quantity: 1 },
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
    const link = (n) => page.locator("main a:visible").filter({ hasText: n });

    await page.goto(`${origin}/inventory`);
    await expect(link("ШтуцерФото")).toBeVisible();
    await expect(link("ДругойТовар")).toBeVisible();

    await page
      .getByTestId("barcode-image-input")
      .setInputFiles(
        fileURLToPath(
          new URL("./fixtures/ean13-4600123000008.png", import.meta.url),
        ),
      );

    // Как после скана камерой: чужие скрыты, точное совпадение — в скан-режиме.
    await expect(link("ШтуцерФото")).toBeVisible();
    await expect(link("ДругойТовар")).toHaveCount(0);
    await expect(page.getByTestId("scan-quick-bar")).toBeVisible();

    console.log("OK: gallery barcode photo works");
  } finally {
    await context.close();
  }
});
