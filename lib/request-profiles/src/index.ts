// Browser-consistent request profiles for outbound data-source fetches.
//
// Why: some RU catalogues tier their bot filters by UA/headers; a stable
// "StockKeeper/1.0" agent is trivially blockable. These profiles mimic real
// desktop browsers requesting a page — with INTERNAL CONSISTENCY as the hard
// rule: an inconsistent set (e.g. Chrome UA with a mismatched sec-ch-ua brand
// version, or Firefox sending CHUa) is a stronger bot signal than a plain UA.
// Every pick() call returns one fully coherent profile; fields never mix.

export type Purpose = "navigate" | "image";

export interface RequestProfile {
  readonly label: string;
  headers(purpose: Purpose): Record<string, string>;
}

interface ChromiumSpec {
  readonly major: number;
  readonly brand: string; // full sec-ch-ua value
  readonly platform: string; // sec-ch-ua-platform value (with quotes)
  readonly os: string; // UA token
  readonly safariToken: string;
}

const CHROMIUM: readonly ChromiumSpec[] = [
  {
    major: 131,
    brand: '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
    platform: '"Windows"',
    os: "Windows NT 10.0; Win64; x64",
    safariToken: "537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  },
  {
    major: 130,
    brand: '"Chromium";v="130", "Google Chrome";v="130", "Not_A Brand";v="99"',
    platform: '"Windows"',
    os: "Windows NT 10.0; Win64; x64",
    safariToken: "537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  },
  {
    major: 128,
    brand: '"Chromium";v="128", "Google Chrome";v="128", "Not_A Brand";v="24"',
    platform: '"macOS"',
    os: "Macintosh; Intel Mac OS X 10_15_7",
    safariToken: "537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  },
  {
    major: 126,
    brand: '"Chromium";v="126", "Google Chrome";v="126", "Not_A Brand";v="24"',
    platform: '"Linux"',
    os: "X11; Linux x86_64",
    safariToken: "537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  },
];

const FIREFOX_UAS: readonly string[] = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
  "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
];

const SAFARI_UAS: readonly string[] = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
];

const LANGS_RU: readonly string[] = [
  "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
  "ru-RU,ru;q=0.8,en;q=0.6",
  "ru,en-US;q=0.7,en;q=0.3",
];

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

const NAV_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const IMG_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
const ENCODING = "gzip, deflate, br";

/** One coherent browser profile; headers() never mixes brands/versions. */
export function buildProfile(rng: () => number = Math.random): RequestProfile {
  const kind = rng();
  const lang = pick(LANGS_RU, rng);

  if (kind < 0.7) {
    const c = pick(CHROMIUM, rng);
    const ua = `Mozilla/5.0 (${c.os}) AppleWebKit/${c.safariToken}`;
    return {
      label: `chrome-${c.major}`,
      headers: (purpose) => ({
        "User-Agent": ua,
        Accept: purpose === "image" ? IMG_ACCEPT : NAV_ACCEPT,
        "Accept-Language": lang,
        "Accept-Encoding": ENCODING,
        "sec-ch-ua": c.brand,
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": c.platform,
        "sec-fetch-dest": purpose === "image" ? "image" : "document",
        "sec-fetch-mode": purpose === "image" ? "no-cors" : "navigate",
        "sec-fetch-site": purpose === "image" ? "cross-site" : "none",
        "sec-fetch-user": "?1",
        "upgrade-insecure-requests": "?1",
      }),
    };
  }

  if (kind < 0.85) {
    const ua = pick(FIREFOX_UAS, rng);
    return {
      label: "firefox",
      // Firefox sends no sec-ch-ua at all; sending CHUa with a Firefox UA is
      // the classic mismatch fingerprint.
      headers: (purpose) => ({
        "User-Agent": ua,
        Accept: purpose === "image" ? IMG_ACCEPT : NAV_ACCEPT,
        "Accept-Language": lang,
        "Accept-Encoding": ENCODING,
        "Sec-Fetch-Dest": purpose === "image" ? "image" : "document",
        "Sec-Fetch-Mode": purpose === "image" ? "no-cors" : "navigate",
        "Sec-Fetch-Site": purpose === "image" ? "cross-site" : "none",
        "Sec-Fetch-User": "?1",
      }),
    };
  }

  const ua = pick(SAFARI_UAS, rng);
  return {
    label: "safari",
    headers: (purpose) => ({
      "User-Agent": ua,
      Accept:
        purpose === "image"
          ? "image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5"
          : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": lang,
      "Accept-Encoding": "gzip, deflate, br",
      "Sec-Fetch-Dest": purpose === "image" ? "image" : "document",
      "Sec-Fetch-Mode": purpose === "image" ? "no-cors" : "navigate",
      "Sec-Fetch-Site": purpose === "image" ? "cross-site" : "none",
    }),
  };
}

// Realistic Russian grocery/household queries: a probe that only ever asks
// the same string looks scripted; real shoppers rotate. Used by the
// proxy-gateway health probes.
export const PROBE_QUERIES: readonly string[] = [
  "молоко",
  "тушёнка",
  "гречка",
  "творог",
  "кетчуп",
  "макароны",
  "чай зелёный",
  "подсолнечное масло",
  "мыло хозяйственное",
  "сахар песок",
];

export function pickQuery(rng: () => number = Math.random): string {
  return pick(PROBE_QUERIES, rng);
}
