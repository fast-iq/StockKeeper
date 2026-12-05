// Routing policy: which destinations go through the free-proxy pool and
// which egress directly. Rationale lives in AGENTS.md: only hosts that ban
// our own datacenter IP are worth the latency of a public proxy, and every
// hop through an untrusted proxy costs speed. Everything else is direct.

export type Route = "pool" | "direct";
export type Decision = Route | "reject";

// Hosts (suffix match) whose public pages ban our server IP. Probing and
// traffic for these ALWAYS uses the pool, never the local egress.
const POOL_HOST_SUFFIXES: readonly string[] = ["krepika.ru"];

// Tunnel only web ports — the gateway must never become a generic pivot.
export const ALLOWED_PORTS: ReadonlySet<number> = new Set([80, 443]);

export function hostUsesPool(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return POOL_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export function decide(hostname: string, port: number): Decision {
  if (!ALLOWED_PORTS.has(port)) return "reject";
  return hostUsesPool(hostname) ? "pool" : "direct";
}
