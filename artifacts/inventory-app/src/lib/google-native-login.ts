import { Browser } from "@capacitor/browser";

/**
 * Google sign-in for the native (Capacitor) build.
 *
 * Google Identity Services (the `GoogleLogin` button used on the web) cannot
 * run inside the app WebView: the OAuth popup never opens, and Google blocks
 * embedded WebViews outright. Instead we run the OAuth code flow in the
 * system browser (Custom Tabs) and poll the API from the WebView — the
 * session cookie is minted by the polling response, on the app's own origin.
 *
 * The WebView keeps the raw `state` secret: only sha256(state) travels
 * through the browser/Google, so a stranger completing a login in their own
 * browser cannot hijack this poll (see api-server services/browser-login.ts).
 */

const POLL_INTERVAL_MS = 2_000;
/** Slightly below the server-side 5-minute TTL — give up before it expires. */
const POLL_TIMEOUT_MS = 280_000;

export type GoogleBrowserLoginResult = {
  status: "ready";
  user: { language: string };
};

/** Distinguishes "user took too long / closed the tab" from server failures. */
export class GoogleBrowserLoginError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) {
    super(message);
    this.timedOut = timedOut;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function closeBrowserTab(): Promise<void> {
  try {
    await Browser.close();
  } catch {
    // Tab may already be closed by the user — irrelevant to the login.
  }
}

/**
 * Opens the Google consent screen in the system browser and resolves once the
 * login completes (or rejects on failure/timeout). Must be called from a user
 * gesture (Browser.open requirement on Android).
 */
export async function loginWithGoogleInBrowser(): Promise<
  GoogleBrowserLoginResult["user"]
> {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await sha256Hex(state);

  const startResponse = await fetch(
    `/api/auth/google/browser/start?challenge=${challenge}`,
  );
  if (!startResponse.ok) {
    const body = (await startResponse.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new GoogleBrowserLoginError(
      body?.error || "Google browser login is unavailable",
    );
  }
  const { url } = (await startResponse.json()) as { url: string };
  await Browser.open({ url });

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    let status: Response;
    try {
      status = await fetch(
        `/api/auth/google/browser/status?state=${encodeURIComponent(state)}`,
      );
    } catch {
      continue; // transient network hiccup — keep polling
    }
    if (status.status === 202) continue; // still waiting on the browser
    if (status.status >= 500) continue; // server hiccup — keep polling
    if (status.status === 404) {
      await closeBrowserTab();
      throw new GoogleBrowserLoginError("Login request is no longer valid");
    }
    const body = (await status.json().catch(() => null)) as
      (GoogleBrowserLoginResult & { status?: string; error?: string }) | null;
    if (status.ok && body?.status === "ready" && body.user) {
      await closeBrowserTab();
      return body.user;
    }
    await closeBrowserTab();
    throw new GoogleBrowserLoginError(body?.error || "Google login failed");
  }

  throw new GoogleBrowserLoginError("Google login timed out", true);
}
