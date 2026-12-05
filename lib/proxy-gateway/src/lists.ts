// Free-proxy list ingestion: fetch known public lists, parse `ip:port`
// lines (plain or with scheme), keep only IPv4 HTTP(S) proxies, dedup.

export const LIST_SOURCES: readonly string[] = [
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/https/data.txt",
];

const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const ENTRY = new RegExp(
  `^(${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET}):(6553[0-5]|655[0-2]\\d|65[0-4]\\d\\d|6[0-4]\\d{3}|[1-5]\\d{4}|[1-9]\\d{0,3})$`,
);

export function parseProxyList(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^[a-z]+:\/\//i, "")
      .replace(/\/+$/, "");
    if (!line || line.startsWith("#")) continue;
    if (ENTRY.test(line)) out.add(line);
  }
  return out;
}

export async function fetchLists(
  fetchFn: typeof fetch = fetch,
  timeoutMs = 20_000,
  sources: readonly string[] = LIST_SOURCES,
): Promise<Set<string>> {
  const merged = new Set<string>();
  await Promise.all(
    sources.map(async (url) => {
      try {
        const res = await fetchFn(url, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return;
        for (const addr of parseProxyList(await res.text())) merged.add(addr);
      } catch {
        // A dead list source just means a smaller candidate batch this cycle.
      }
    }),
  );
  return merged;
}
