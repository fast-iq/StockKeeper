export interface Entry {
  addr: string;
  score: number;
  latencyMs: number;
  okCount: number;
  failCount: number;
  lastOkAt: number;
  lastFailAt: number;
  quarantineUntil: number;
  lastProbedAt: number;
  probedOnce: boolean;
}
export interface PoolOptions {
  maxLive: number;
  ttlMs: number;
  now: () => number;
}
export declare class ProxyPool {
  private entries;
  private readonly opts;
  constructor(opts: PoolOptions);
  addCandidates(addrs: Iterable<string>): number;
  markOk(addr: string, latencyMs: number): void;
  markFail(addr: string): void;
  private fresh;
  /** Eligible for serving: probed OK recently, not quarantined, not stale. */
  live(): Entry[];
  /** Top-N serving candidates, score-ordered with a light shuffle so not
   * every request hammers the single best proxy (their owners hate that). */
  pickForRequest(n: number, rng?: () => number): Entry[];
  /** Candidates needing a probe: never-probed first, then stale. */
  toProbe(limit: number): Entry[];
  dropStale(): void;
  size(): number;
  snapshot(): Record<string, unknown>;
}
//# sourceMappingURL=pool.d.ts.map
