import path from "node:path";
import { fileURLToPath } from "node:url";
import { rm } from "node:fs/promises";
import { build as esbuild } from "esbuild";

const pkgDir = path.dirname(fileURLToPath(import.meta.url));

const distDir = path.resolve(pkgDir, "dist");
await rm(distDir, { recursive: true, force: true });

// The gateway imports only node builtins + @workspace/request-profiles;
// bundling yields ONE runtime file, so the production image needs no
// node_modules at all.
await esbuild({
  entryPoints: [path.resolve(pkgDir, "src/index.ts")],
  platform: "node",
  target: "node24",
  bundle: true,
  format: "esm",
  sourcemap: true,
  outdir: distDir,
  outExtension: { ".js": ".mjs" },
  logLevel: "info",
});
