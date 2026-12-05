// Composition root: config from env, background cycles (list refresh,
// quality probing), HTTP server on PORT (compose-internal only — the image
// never publishes it).

import { fetchLists } from "./lists.js";
import { ProxyPool } from "./pool.js";
import { probeProxyCandidate } from "./probe.js";
import { createGatewayServer, type GatewayMetrics } from "./server.js";

const PORT = Number(process.env.PORT ?? 8080);
const REFRESH_MS = Number(process.env.GATEWAY_REFRESH_MIN ?? 15) * 60_000;
const PROBE_MS = Number(process.env.GATEWAY_PROBE_MIN ?? 10) * 60_000;
const PROBE_TTL_MS = Number(process.env.GATEWAY_TTL_MIN ?? 45) * 60_000;
const PROBE_CONCURRENCY = Number(process.env.GATEWAY_PROBE_CONCURRENCY ?? 15);
const PROBE_BATCH = Number(process.env.GATEWAY_PROBE_BATCH ?? 250);
const MAX_LIVE = Number(process.env.GATEWAY_MAX_LIVE ?? 25);
const PROBE_HOST = process.env.GATEWAY_PROBE_HOST ?? "www.krepika.ru";

const metrics: GatewayMetrics = {
  connectTotal: 0,
  poolOk: 0,
  poolFail: 0,
  directTotal: 0,
  rejected: 0,
};

const pool = new ProxyPool({
  maxLive: MAX_LIVE,
  ttlMs: PROBE_TTL_MS,
  now: Date.now,
});

const log = (msg: string, extra?: unknown) =>
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      msg,
      ...(extra ? { extra } : {}),
    }),
  );

async function refreshLists(): Promise<void> {
  const addrs = await fetchLists();
  const added = pool.addCandidates(addrs);
  log("lists refreshed", { fetched: addrs.size, added, total: pool.size() });
}

async function probeCycle(): Promise<void> {
  const queue = pool.toProbe(PROBE_BATCH);
  if (queue.length === 0) return;
  let ok = 0;
  let i = 0;
  const workers = Array.from({ length: PROBE_CONCURRENCY }, async () => {
    while (i < queue.length) {
      const entry = queue[i++];
      const [host, port] = entry.addr.split(":");
      const res = await probeProxyCandidate({
        proxyAddr: entry.addr,
        host: PROBE_HOST,
      });
      if (res.ok) {
        pool.markOk(entry.addr, res.latencyMs);
        ok += 1;
      } else {
        pool.markFail(entry.addr);
      }
      void host;
      void port;
      // Random think-time between probes: no hammering patterns.
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 400));
    }
  });
  await Promise.all(workers);
  pool.dropStale();
  log("probe cycle", {
    probed: queue.length,
    ok,
    live: pool.live().length,
    total: pool.size(),
  });
}

function cycle(fn: () => Promise<void>, everyMs: number): NodeJS.Timeout {
  const run = () =>
    fn().catch((e) =>
      log("cycle error", String(e instanceof Error ? e.message : e)),
    );
  run();
  return setInterval(run, everyMs);
}

const server = createGatewayServer(pool, metrics);
server.listen(PORT, "0.0.0.0", () => log("gateway listening", { port: PORT }));

const timers = [
  cycle(async () => {
    await refreshLists();
    await probeCycle();
  }, REFRESH_MS),
  cycle(probeCycle, PROBE_MS),
];

const shutdown = () => {
  log("shutting down");
  for (const t of timers) clearInterval(t);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3_000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
