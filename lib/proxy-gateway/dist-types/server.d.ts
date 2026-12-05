import http from "node:http";
import type { ProxyPool } from "./pool.js";
export interface GatewayMetrics {
  connectTotal: number;
  poolOk: number;
  poolFail: number;
  directTotal: number;
  rejected: number;
}
interface Upstream {
  addr: string;
  host: string;
  port: number;
}
export declare function createGatewayServer(
  pool: ProxyPool,
  metrics: GatewayMetrics,
): http.Server;
export type { Upstream };
//# sourceMappingURL=server.d.ts.map
