import { createHash } from "node:crypto";

/**
 * Pending-logins store for the "Google sign-in via system browser" flow
 * (native/Capacitor app: the WebView cannot run Google Identity Services, so
 * the OAuth consent happens in the system browser and the WebView polls for
 * the result — see routes/auth.ts `/auth/google/browser/*`).
 *
 * Security model:
 * - The WebView generates a high-entropy `state` (32 random bytes, base64url)
 *   and reveals only its SHA-256 (`challenge`) to the browser/Google. The
 *   browser flow therefore cannot leak the polling secret; an attacker who
 *   completes their own Google login in a victim's browser cannot link it to
 *   the victim's WebView without knowing the preimage of the challenge.
 * - Entries are single-use, expire after `CHALLENGE_TTL_MS`, and the session
 *   is only ever established via the polling request itself (cookie set on the
 *   WebView's own origin).
 *
 * The store is process-local on purpose: the compose deployment runs a single
 * api container, and losing pending flows on a restart is an acceptable,
 * self-healing failure (the app shows an error and the user retries).
 */

export const CHALLENGE_TTL_MS = 5 * 60_000;

/** Hard cap on concurrent pending flows (FIFO eviction). */
export const MAX_ENTRIES = 500;

type BrowserLoginEntry =
  | { status: "pending"; expiresAt: number }
  | { status: "ready"; userId: number; expiresAt: number }
  | { status: "failed"; error: string; expiresAt: number };

const entries = new Map<string, BrowserLoginEntry>();

/** sha256(rawState) — hex. The challenge Google carries as `state`. */
export function hashState(rawState: string): string {
  return createHash("sha256").update(rawState, "utf8").digest("hex");
}

export function isValidChallenge(challenge: string): boolean {
  return /^[a-f0-9]{64}$/.test(challenge);
}

function sweepExpired(now: number): void {
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(key);
  }
}

function insert(challenge: string, entry: BrowserLoginEntry): void {
  if (!entries.has(challenge) && entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value as string | undefined;
    if (oldest !== undefined) entries.delete(oldest);
  }
  entries.set(challenge, entry);
}

/** (Re)start a pending login for `challenge`. */
export function beginLogin(challenge: string, now = Date.now()): void {
  sweepExpired(now);
  insert(challenge, { status: "pending", expiresAt: now + CHALLENGE_TTL_MS });
}

/** Attach the authenticated user. Only valid on a live pending entry. */
export function markReady(
  challenge: string,
  userId: number,
  now = Date.now(),
): boolean {
  const entry = entries.get(challenge);
  if (!entry || entry.status !== "pending" || entry.expiresAt <= now) {
    return false;
  }
  entries.set(challenge, {
    status: "ready",
    userId,
    expiresAt: now + CHALLENGE_TTL_MS,
  });
  return true;
}

/** Record a terminal failure so the polling app learns immediately. */
export function markFailed(
  challenge: string,
  error: string,
  now = Date.now(),
): void {
  sweepExpired(now);
  insert(challenge, {
    status: "failed",
    error: error.slice(0, 200),
    expiresAt: now + CHALLENGE_TTL_MS,
  });
}

export type BrowserLoginStatus =
  | { kind: "none" }
  | { kind: "pending" }
  | { kind: "ready"; userId: number }
  | { kind: "failed"; error: string };

/** Non-destructive peek; expired/unknown report as "none". */
export function getStatus(
  challenge: string,
  now = Date.now(),
): BrowserLoginStatus {
  const entry = entries.get(challenge);
  if (!entry || entry.expiresAt <= now) return { kind: "none" };
  if (entry.status === "pending") return { kind: "pending" };
  if (entry.status === "ready") return { kind: "ready", userId: entry.userId };
  return { kind: "failed", error: entry.error };
}

/**
 * Consume a terminal result (ready or failed). Single-use: a second call
 * reports "none", so a result can never be claimed twice.
 */
export function takeResult(
  challenge: string,
  now = Date.now(),
): Exclude<BrowserLoginStatus, { kind: "pending" }> {
  const entry = entries.get(challenge);
  if (!entry || entry.expiresAt <= now || entry.status === "pending") {
    return { kind: "none" };
  }
  entries.delete(challenge);
  if (entry.status === "ready") return { kind: "ready", userId: entry.userId };
  return { kind: "failed", error: entry.error };
}

/** Test helper: wipe all pending flows. */
export function resetBrowserLoginStore(): void {
  entries.clear();
}
