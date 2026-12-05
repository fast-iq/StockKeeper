export type Route = "pool" | "direct";
export type Decision = Route | "reject";
export declare const ALLOWED_PORTS: ReadonlySet<number>;
export declare function hostUsesPool(hostname: string): boolean;
export declare function decide(hostname: string, port: number): Decision;
//# sourceMappingURL=policy.d.ts.map
