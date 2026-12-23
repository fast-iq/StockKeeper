import js from "@eslint/js";
import tseslint from "typescript-eslint";
import security from "eslint-plugin-security";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      ".local/**",
      ".cache/**",
      "**/dist/**",
      "**/node_modules/**",
      "**/generated/**",
      "**/*.tsbuildinfo",
      "**/coverage/**",
      "**/.coverage/**",
      "scripts/tsx/**",
      "*.config.js",
      // Capacitor native project (Java/Gradle) + its generated web assets
      "artifacts/inventory-app/android/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,js,mjs}"],
    plugins: { security },
    rules: {
      ...(security.configs.recommended?.rules ?? {}),
      "security/detect-object-injection": "off",
      "security/detect-non-literal-fs-filename": "warn",
      "security/detect-non-literal-regexp": "warn",
      "security/detect-possible-timing-attacks": "warn",
      "security/detect-non-literal-require": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["**/*.{mjs,js,cjs}"],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    files: ["**/public/sw.js"],
    languageOptions: {
      globals: { ...globals.serviceworker },
    },
  },
  {
    files: [
      "**/*.mjs",
      "artifacts/mockup-sandbox/mockupPreviewPlugin.ts",
      "scripts/**",
    ],
    rules: {
      "security/detect-non-literal-fs-filename": "off",
    },
  },
  prettier,
);
