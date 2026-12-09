// Proxy pool state: candidate admission, probing bookkeeping, quarantine
// with exponential backoff, and request-side selection. Time is injectable
// so unit tests run without sleeping.

export interface Entry {
  addr: string;
  score: number; // EWMA of probe success 0..1
  latencyMs: number; // EWMA of successful latency
  okCount: number;
  failCount: number;
  lastOkAt: number;
  lastFailAt: number;
  quarantineUntil: number;
  lastProbedAt: number;
  probedOnce: boolean;
}

export interface PoolOptions {
  maxLive: number; // cap of entries eligible for traffic
  ttlMs: number; // an OK entry goes stale (re-probe needed) after this
  now: () => number;
}

const QUARANTINE_BASE_MS = 10 * 60_000;
const QUARANTINE_CAP_MS = 2 * 60 * 60_000;
const MAX_FAILURES = 6;

export class ProxyPool {
  private entries = new Map<string, Entry>();
  private readonly opts: PoolOptions;

  constructor(opts: PoolOptions) {
    this.opts = opts;
  }

  addCandidates(addrs: Iterable<string>): number {
    let added = 0;
    for (const addr of addrs) {
      if (this.entries.has(addr)) continue;
      added += 1;
      this.entries.set(addr, {
        addr,
        score: 0.5, // unknown: neutral, probes will decide
        latencyMs: 0,
        okCount: 0,
        failCount: 0,
        lastOkAt: 0,
        lastFailAt: 0,
        quarantineUntil: 0,
        lastProbedAt: 0,
        probedOnce: false,
      });
    }
    return added;
  }

  markOk(addr: string, latencyMs: number): void {
    const now = this.opts.now();
    const e = this.entries.get(addr) ?? this.fresh(addr, now);
    e.score = Math.min(1, e.score * 0.7 + 0.3);
    e.latencyMs = e.latencyMs ? e.latencyMs * 0.7 + latencyMs * 0.3 : latencyMs;
    e.okCount += 1;
    e.lastOkAt = now;
    e.lastProbedAt = now;
    e.probedOnce = true;
    e.quarantineUntil = 0;
  }

  markFail(addr: string): void {
    const now = this.opts.now();
    const e = this.entries.get(addr) ?? this.fresh(addr, now);
    e.score = Math.max(0, e.score * 0.4);
    e.failCount += 1;
    e.lastFailAt = now;
    e.lastProbedAt = now;
    e.probedOnce = true;
    if (e.failCount >= MAX_FAILURES) {
      this.entries.delete(addr);
      return;
    }
    e.quarantineUntil =
      now +
      Math.min(QUARANTINE_CAP_MS, QUARANTINE_BASE_MS * 2 ** (e.failCount - 1));
  }

  private fresh(addr: string, now: number): Entry {
    const e: Entry = {
      addr,
      score: 0.5,
      latencyMs: 0,
      okCount: 0,
      failCount: 0,
      lastOkAt: 0,
      lastFailAt: 0,
      quarantineUntil: 0,
      lastProbedAt: now,
      probedOnce: false,
    };
    this.entries.set(addr, e);
    return e;
  }

  /** Eligible for serving: probed OK recently, not quarantined, not stale. */
  live(): Entry[] {
    const now = this.opts.now();
    return [...this.entries.values()]
      .filter(
        (e) =>
          e.okCount > 0 &&
          e.quarantineUntil <= now &&
          now - e.lastOkAt <= this.opts.ttlMs,
      )
      .sort((a, b) => b.score - a.score || a.latencyMs - b.latencyMs);
  }

  /** Top-N serving candidates for a request budget. Entries whose probed
   * latency already exceeds `maxLatencyMs` can never deliver inside the
   * client's timeout, yet each tried one burns a 10-minute quarantine —
   * so they are skipped (unless nothing faster exists: slow beats 502).
   * The light shuffle stays among the eligible head so we do not hammer
   * the single best proxy (their owners hate that). */
  pickForRequest(
    n: number,
    rng: () => number = Math.random,
    maxLatencyMs = Number.POSITIVE_INFINITY,
  ): Entry[] {
    const live = this.live();
    const eligible = live.filter((e) => e.latencyMs <= maxLatencyMs);
    // When the budget filter is active, proven-fast matters more than a
    // marginally better EWMA score: a 13 s proxy inside a 25 s budget loses
    // to a 6 s one every time (score-desc live() order would try it first).
    const base = (
      eligible.length
        ? eligible.sort((a, b) => a.latencyMs - b.latencyMs)
        : live
    ).slice(0, Math.max(n * 2, n));
    const top = [...base];
    // Shuffle the RETRY tail only — position 0 stays the fastest candidate:
    // the first attempt is the one that has to fit the client's budget.
    for (let i = top.length - 1; i > 1; i -= 1) {
      if (rng() < 0.5) {
        const j = 1 + Math.floor(rng() * i);
        [top[i], top[j]] = [top[j], top[i]];
      }
    }
    return top.slice(0, n);
  }

  /** Candidates needing a probe: never-probed first, then stale. */
  toProbe(limit: number): Entry[] {
    const now = this.opts.now();
    const never: Entry[] = [];
    const stale: Entry[] = [];
    for (const e of this.entries.values()) {
      if (e.quarantineUntil > now) continue;
      if (!e.probedOnce) never.push(e);
      else if (e.okCount > 0 && now - e.lastOkAt > this.opts.ttlMs)
        stale.push(e);
      else if (e.okCount === 0 && now - e.lastProbedAt > 60 * 60_000)
        stale.push(e);
    }
    return [...never, ...stale].slice(0, limit);
  }

  dropStale(): void {
    const now = this.opts.now();
    for (const e of [...this.entries.values()]) {
      const lastActivity = Math.max(e.lastOkAt, e.lastFailAt);
      // Never-probed candidates are only useful for one probe cycle.
      if (e.okCount === 0 && now - e.lastProbedAt > 2 * this.opts.ttlMs) {
        this.entries.delete(e.addr);
      } else if (lastActivity && now - lastActivity > 6 * this.opts.ttlMs) {
        this.entries.delete(e.addr);
      }
    }
    // Hard cap: keep the best-scored live, drop the rest of the live ones.
    const live = this.live();
    if (live.length > this.opts.maxLive) {
      for (const e of live.slice(this.opts.maxLive))
        this.entries.delete(e.addr);
    }
  }

  size(): number {
    return this.entries.size;
  }

  snapshot(): Record<string, unknown> {
    const live = this.live();
    return {
      entries: this.entries.size,
      live: live.length,
      best: live.slice(0, 5).map((e) => ({
        addr: e.addr,
        score: Number(e.score.toFixed(2)),
        latencyMs: Math.round(e.latencyMs),
        ok: e.okCount,
      })),
    };
  }
}
