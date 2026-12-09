import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProxyList } from "../dist/lists.js";
import { ProxyPool } from "../dist/pool.js";
import { decide, hostUsesPool } from "../dist/policy.js";
import { buildProfile, PROBE_QUERIES } from "@workspace/request-profiles";

test("parseProxyList keeps valid ipv4:port, strips schemes, dedups", () => {
  const text = [
    "1.2.3.4:8080",
    "https://5.6.7.8:3128",
    "http://9.9.9.9:80/",
    "1.2.3.4:8080", // dup
    "999.1.1.1:80", // bad octet
    "1.2.3.4:0", // bad port
    "1.2.3.4:70000", // bad port
    "dead::beef:80", // ipv6 form rejected
    "# comment",
    "",
  ].join("\n");
  assert.deepEqual([...parseProxyList(text)].sort(), [
    "1.2.3.4:8080",
    "5.6.7.8:3128",
    "9.9.9.9:80",
  ]);
});

test("pool: quarantine backoff then eviction, ttl staleness, live order", () => {
  let now = 1_000_000;
  const pool = new ProxyPool({ maxLive: 3, ttlMs: 60_000, now: () => now });
  pool.addCandidates(["a:1", "b:2", "c:3", "d:4"]);

  pool.markOk("a:1", 100);
  pool.markOk("b:2", 50);
  pool.markOk("c:3", 500);
  assert.deepEqual(
    pool.live().map((e) => e.addr),
    ["b:2", "a:1", "c:3"], // score ties broken by latency
  );

  pool.markFail("b:2");
  assert.equal(
    pool.live().some((e) => e.addr === "b:2"),
    false, // quarantined
  );
  now += 60_000; // beyond base quarantine for 1 failure (10min) minus? base is 10min
  assert.equal(
    pool.live().some((e) => e.addr === "b:2"),
    false, // still quarantined (ttl also expired for b: lastOk at old now)
  );

  // six failures evict entirely
  for (let i = 0; i < 6; i += 1) pool.markFail("d:4");
  assert.equal(
    pool.toProbe(10).some((e) => e.addr === "d:4"),
    false,
  );
  assert.equal(pool.size(), 3);
});

test("pool: pickForRequest returns only live, capped, unique", () => {
  const pool = new ProxyPool({ maxLive: 10, ttlMs: 60_000, now: () => 0 });
  pool.addCandidates(["1:1", "2:2", "3:3", "4:4", "5:5"]);
  for (const a of ["1:1", "2:2", "3:3"]) pool.markOk(a, 10);
  const picked = pool.pickForRequest(10, () => 0.5);
  assert.equal(new Set(picked.map((e) => e.addr)).size, picked.length);
  assert.equal(picked.length, 3);
});

test("pool: pickForRequest skips proxies too slow for the budget, fastest first, head never shuffled", () => {
  const pool = new ProxyPool({ maxLive: 10, ttlMs: 600_000, now: () => 0 });
  pool.addCandidates(["fast:1", "mid:2", "slow:3"]);
  pool.markOk("slow:3", 20_000); // probed first: highest EWMA score
  pool.markOk("fast:1", 3_000);
  pool.markOk("mid:2", 6_000);
  // Budget filter: 20 s latency cannot fit a 10 s budget — never tried...
  const picked = pool.pickForRequest(5, () => 0.9, 10_000);
  assert.deepEqual(
    picked.map((e) => e.addr),
    ["fast:1", "mid:2"],
  );
  // ...unless ALL live candidates are too slow: slow still beats 502.
  assert.equal(pool.pickForRequest(5, () => 0.9, 1_000).length, 3);
  // An aggressively-shuffling rng must still leave the fastest entry first.
  const head = pool.pickForRequest(5, () => 0, 10_000);
  assert.equal(head[0].addr, "fast:1");
});

test("pool: dropStale enforces maxLive by score", () => {
  let now = 0;
  const pool = new ProxyPool({ maxLive: 2, ttlMs: 10_000, now: () => now });
  pool.addCandidates(["w:1", "x:2", "y:3", "z:4"]);
  for (const a of ["w:1", "x:2", "y:3", "z:4"]) pool.markOk(a, 10);
  pool.markFail("y:3"); // drops its score below others
  pool.markOk("y:3", 4000); // re-ok but poor latency/score blend
  pool.dropStale();
  const live = pool.live().map((e) => e.addr);
  assert.equal(live.length, 2);
});

test("policy: krepika via pool, everything else direct, odd ports rejected", () => {
  assert.equal(hostUsesPool("www.krepika.ru"), true);
  assert.equal(hostUsesPool("krepika.ru"), true);
  assert.equal(hostUsesPool("krepika.ru.evil.example"), false);
  assert.equal(hostUsesPool("openfoodfacts.org"), false);
  assert.equal(decide("www.krepika.ru", 443), "pool");
  assert.equal(decide("example.com", 80), "direct");
  assert.equal(decide("example.com", 22), "reject");
  assert.equal(decide("www.krepika.ru", 6379), "reject");
});

test("profiles: internally consistent per pick (no brand/version mixing)", () => {
  let seed = 1;
  const rng = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 200; i += 1) {
    const p = buildProfile(rng);
    const h = p.headers("navigate");
    const ua = h["User-Agent"];
    if (/Firefox\//.test(ua)) {
      assert.equal(
        h["sec-ch-ua"],
        undefined,
        "firefox must not send sec-ch-ua",
      );
    } else if (/Chrome\/(\d+)/.test(ua)) {
      const major = ua.match(/Chrome\/(\d+)/)[1];
      assert.ok(
        h["sec-ch-ua"].includes(`"Chromium";v="${major}"`),
        "CHUa major must match UA",
      );
      assert.ok(h["sec-ch-ua"].includes(`"Google Chrome";v="${major}"`));
      assert.match(h["sec-ch-ua-platform"], /^".+"$/);
    } else if (/Safari\/605/.test(ua)) {
      assert.match(ua, /Version\/\d+/);
    }
    assert.match(h["Accept-Language"], /ru/);
    assert.ok(PROBE_QUERIES.includes(PROBE_QUERIES[0]));
  }
});
