export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  stage: "connect" | "connect-head" | "tls" | "http" | "body";
  detail?: string;
}
export interface ProbeOptions {
  proxyAddr: string;
  host: string;
  timeoutMs?: number;
  rng?: () => number;
  minBodyBytes?: number;
}
export declare function probeProxyCandidate(
  opts: ProbeOptions,
): Promise<ProbeResult>;
//# sourceMappingURL=probe.d.ts.map
