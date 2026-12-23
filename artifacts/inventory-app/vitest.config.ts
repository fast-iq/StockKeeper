import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// FE-юниты (TECH_SPEC §11.2): vitest + testing-library в jsdom. Отдельный
// конфиг, чтобы не тянуть replit/tailwind-плагины приложения.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
