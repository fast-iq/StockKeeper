import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { expect } from "@playwright/test";
import { browserHarness } from "./helpers/browser-harness.mjs";

let harness;
before(async () => {
  harness = await browserHarness();
});
after(async () => {
  if (harness) await harness.close();
});

// RFC 6238 (SHA1/30/6) — как Google Authenticator; полный 8-байтный код
// берётся по модулю 10^6 (НЕ срезом слева — классическая ошибка).
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totpCode(secretBase32) {
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const ch of secretBase32) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[off] & 0x7f) << 24) |
    ((hmac[off + 1] & 0xff) << 16) |
    ((hmac[off + 2] & 0xff) << 8) |
    (hmac[off + 3] & 0xff);
  return String(code % 1e6).padStart(6, "0");
}

// Регрессия 2FA TOTP (TECH_SPEC §11.5): настройка в UI (секрет с сервера),
// отказ по неверному коду, включение верным, логин-гейт totp_required,
// вход с верным кодом, выключение.
test("2FA TOTP: setup in settings, login gate, disable", async () => {
  const { h, browser, origin } = harness;
  const account = await h.account();

  const context = await browser.newContext({
    locale: "ru-RU",
    viewport: { width: 900, height: 900 },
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

    // Настройка 2FA в разделе настроек.
    await page.goto(`${origin}/settings`);
    await page.getByTestId("totp-settings").waitFor();
    await page.getByTestId("button-totp-start").click();
    const secret = (
      await page.locator('[data-testid="totp-settings"] code').textContent()
    ).trim();
    assert.match(secret, /^[A-Z2-7]{32}$/);
    await expect(page.getByTestId("link-otpauth")).toBeVisible();

    // Неверный код — отказ (текст = серверная ошибка, она приоритетнее i18n
    // в TotpSettings: err.data.error || t("totp.invalidCode")); верный — включение.
    await page.getByTestId("input-totp-enable").fill("000000");
    await page.getByTestId("button-totp-enable").click();
    await expect(page.getByRole("alert")).toContainText(
      /Invalid code|Неверный код/,
    );
    await page.getByTestId("input-totp-enable").fill(totpCode(secret));
    await page.getByTestId("button-totp-enable").click();
    await expect(page.getByTestId("input-totp-disable")).toBeVisible();
    const me = await h.json(account.cookie, "/auth/me", undefined, 200, "GET");
    assert.equal(me.totpEnabled, true);

    // API-гейт: без кода — 401 totp_required, с верным — сессия.
    const gate = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: account.email,
        password: account.password,
      }),
    });
    assert.equal(gate.status, 401);
    const gateBody = await gate.json();
    assert.equal(gateBody.code, "totp_required");
    const okLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: account.email,
        password: account.password,
        code: totpCode(secret),
      }),
    });
    assert.equal(okLogin.status, 200);

    // UI-гейт на экране входа: код с серверной формы.
    await h.json(account.cookie, "/auth/logout", {}, 200);
    const loginPage = await context.newPage();
    loginPage.setDefaultTimeout(30000);
    await loginPage.goto(`${origin}/login`);
    await loginPage.locator('input[type="email"]').fill(account.email);
    await loginPage.locator('input[type="password"]').fill(account.password);
    await loginPage.locator('input[type="password"]').press("Enter");
    await expect(loginPage.getByText("Двухфакторная защита")).toBeVisible();
    await loginPage.locator("#totp-code").fill("123456");
    await loginPage.locator("#totp-code").press("Enter");
    // Ошибка на экране входа — тост (не role=alert).
    await expect(
      loginPage.getByText("Неверный или устаревший код").first(),
    ).toBeVisible();
    await loginPage.locator("#totp-code").fill(totpCode(secret));
    await loginPage.locator("#totp-code").press("Enter");
    await loginPage.waitForURL((u) => new URL(u).pathname === "/dashboard");

    // Выключение верным кодом — секция возвращается к «Включить 2FA».
    await loginPage.goto(`${origin}/settings`);
    await loginPage.getByTestId("totp-settings").waitFor();
    await loginPage.getByTestId("input-totp-disable").fill(totpCode(secret));
    await loginPage
      .getByTestId("totp-settings")
      .getByRole("button", { name: "Выключить 2FA" })
      .click();
    await expect(loginPage.getByTestId("button-totp-start")).toBeVisible();
    // Сессия account.cookie убита logout'ом; me сверяем из живой сессии
    // loginPage (in-page fetch с cookie-jar).
    const meOff = await loginPage.evaluate(() =>
      fetch("/api/auth/me", { credentials: "include" }).then((r) => r.json()),
    );
    assert.equal(meOff.totpEnabled, false);

    console.log("OK: 2FA TOTP flow works");
  } finally {
    await context.close();
  }
});
