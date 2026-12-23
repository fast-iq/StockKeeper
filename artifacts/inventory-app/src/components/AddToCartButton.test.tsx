// FE-тест «корзины из списка» (TECH_SPEC §11.2, первая партия):
// клик добавляет позицию, повторный клик наращивает quantity существующей
// незакрытой позиции, а не создаёт дубль.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AddToCartButton } from "@/components/AddToCartButton";
import type { Item } from "@workspace/api-client-react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

type Call = { method: string; url: string; body: unknown };
let calls: Call[];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (url === "/api/shopping-list" && method === "GET")
        return jsonResponse(200, cart);
      if (url === "/api/shopping-list" && method === "POST")
        return jsonResponse(201, { id: 11, itemId: 42, ...body });
      if (url.startsWith("/api/shopping-list/") && method === "PATCH")
        return jsonResponse(200, { id: Number(url.split("/").pop()), ...body });
      return jsonResponse(404, { error: "unexpected " + method + " " + url });
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

let cart: unknown[] = [];

function renderButton() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const item = { id: 42, name: "Болт М8" } as Item;
  return render(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(AddToCartButton, { item }),
    ),
  );
}

const button = () =>
  screen.getByRole("button", { name: "inventory.addToCart" });

describe("AddToCartButton", () => {
  it("пустая корзина: клик — POST с itemId/name/quantity=1", async () => {
    cart = [];
    renderButton();
    await userEvent.click(button());
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        url: "/api/shopping-list",
        body: { itemId: 42, name: "Болт М8", quantity: 1 },
      }),
    );
  });

  it("позиция уже в корзине: клик — PATCH quantity+1, без нового POST", async () => {
    cart = [
      {
        id: 7,
        itemId: 42,
        name: "Болт М8",
        quantity: 2,
        note: null,
        checked: false,
      },
    ];
    renderButton();
    // Клик до резолва GET попал бы в ветку POST — ждём загрузки корзины
    // (кнопка переименовывается в «в корзине», значок — часть имени).
    const inCartButton = await waitFor(() =>
      screen.getByRole("button", { name: /^inventory\.inCart/ }),
    );
    await userEvent.click(inCartButton);
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "PATCH",
        url: "/api/shopping-list/7",
        body: { quantity: 3 },
      }),
    );
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("отмеченная (купленная) позиция не считается корзиной — новый POST", async () => {
    cart = [
      {
        id: 7,
        itemId: 42,
        name: "Болт М8",
        quantity: 2,
        note: null,
        checked: true,
      },
    ];
    renderButton();
    await userEvent.click(button());
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST")).toBe(true),
    );
  });
});
