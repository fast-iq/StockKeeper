import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { testDatabaseUrl } from "../../api-server/tests/helpers/transfer-test-database.mjs";

// Validate before starting a browser, Vite, child process or SQL connection.
try {
  testDatabaseUrl(process.env.TRANSFER_TEST_DATABASE_URL, process.env.NODE_ENV);
} catch {
  console.error(
    "Use NODE_ENV=test and TRANSFER_TEST_DATABASE_URL pointing to the local stockkeeper_transfer_test database as transfer_test. No application database fallback is allowed.",
  );
  process.exit(1);
}

// Never pass application DB, OAuth, SMTP, connector secrets or .env settings.
const env = {
  NODE_ENV: "test",
  TRANSFER_TEST_DATABASE_URL: process.env.TRANSFER_TEST_DATABASE_URL,
};
for (const key of [
  "PATH",
  "HOME",
  "TMPDIR",
  "SYSTEMROOT",
  "SystemRoot",
  "TEMP",
  "TMP",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH",
  "NODE_V8_COVERAGE",
])
  if (process.env[key]) env[key] = process.env[key];

// Under `c8 node tests/run-data-exchange.mjs …` NODE_V8_COVERAGE is set:
// tell the transfer harness to keep its runtime bundle + source map there,
// so c8 can map coverage back to the TypeScript sources when reporting.
// The dir must live under artifacts/api-server: the bundle keeps externals
// (pino-http, pg, …) unbundled and resolves them through parent node_modules.
if (env.NODE_V8_COVERAGE) {
  const coverageDir = fileURLToPath(
    new URL("../../api-server/.coverage", import.meta.url),
  );
  mkdirSync(coverageDir, { recursive: true });
  env.STOCKKEEPER_COVERAGE_DIR = coverageDir;
}

const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-concurrency=1",
    ...(process.argv.length > 2
      ? process.argv.slice(2)
      : ["data-exchange.browser.test.mjs", "language.browser.test.mjs"]
    ).map((file) => fileURLToPath(new URL(file, import.meta.url))),
  ],
  { env, stdio: "inherit", timeout: 300_000 },
);
if (result.error)
  console.error("Browser test process failed:", result.error.code);
process.exit(result.status ?? 1);
