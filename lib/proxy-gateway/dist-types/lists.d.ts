export declare const LIST_SOURCES: readonly string[];
export declare function parseProxyList(text: string): Set<string>;
export declare function fetchLists(
  fetchFn?: typeof fetch,
  timeoutMs?: number,
  sources?: readonly string[],
): Promise<Set<string>>;
//# sourceMappingURL=lists.d.ts.map
