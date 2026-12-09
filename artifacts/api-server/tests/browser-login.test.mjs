import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHALLENGE_TTL_MS,
  beginLogin,
  getStatus,
  hashState,
  isValidChallenge,
  markFailed,
  markReady,
  resetBrowserLoginStore,
  takeResult,
} from "../src/services/browser-login.ts";

const T0 = 1_700_000_000_000;

function freshChallenge() {
  // 32 random bytes → base64url-ish raw state; only its hash matters here.
  const raw = `state-${Math.random().toString(36).slice(2)}-abcdefGHIJ0123456789_-kz`;
  return { raw, challenge: hashState(raw) };
}

test("hashState is a stable 64-hex digest, distinct per input", () => {
  const a = hashState("alpha");
  assert.equal(a, hashState("alpha"));
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.notEqual(a, hashState("beta"));
});

test("isValidChallenge accepts only 64-hex", () => {
  assert.equal(isValidChallenge(hashState("x")), true);
  assert.equal(isValidChallenge("A".repeat(64)), false); // uppercase
  assert.equal(isValidChallenge("a".repeat(63)), false);
  assert.equal(isValidChallenge(""), false);
});

test("pending → ready → single-use takeResult", () => {
  resetBrowserLoginStore();
  const { challenge } = freshChallenge();
  beginLogin(challenge, T0);
  assert.deepEqual(getStatus(challenge, T0), { kind: "pending" });

  assert.equal(markReady(challenge, 42, T0 + 1000), true);
  assert.deepEqual(getStatus(challenge, T0 + 1000), {
    kind: "ready",
    userId: 42,
  });
  // Peek must not consume: the polling app may read status repeatedly.
  assert.deepEqual(getStatus(challenge, T0 + 1001), {
    kind: "ready",
    userId: 42,
  });

  assert.deepEqual(takeResult(challenge, T0 + 1002), {
    kind: "ready",
    userId: 42,
  });
  // A second claim finds nothing (session minted at most once).
  assert.deepEqual(takeResult(challenge, T0 + 1003), { kind: "none" });
});

test("markReady only works on a live pending entry", () => {
  resetBrowserLoginStore();
  const { challenge } = freshChallenge();
  assert.equal(markReady(challenge, 7, T0), false); // never begun

  beginLogin(challenge, T0);
  assert.equal(markReady(challenge, 7, T0 + CHALLENGE_TTL_MS + 1), false); // expired
  assert.deepEqual(getStatus(challenge, T0 + CHALLENGE_TTL_MS + 1), {
    kind: "none",
  });
});

test("failed result is reported once, then gone", () => {
  resetBrowserLoginStore();
  const { challenge } = freshChallenge();
  beginLogin(challenge, T0);
  markFailed(challenge, "email_unverified", T0 + 500);
  assert.deepEqual(getStatus(challenge, T0 + 500), {
    kind: "failed",
    error: "email_unverified",
  });
  assert.deepEqual(takeResult(challenge, T0 + 600), {
    kind: "failed",
    error: "email_unverified",
  });
  assert.deepEqual(takeResult(challenge, T0 + 601), { kind: "none" });
});

test("entries expire after the TTL", () => {
  resetBrowserLoginStore();
  const { challenge } = freshChallenge();
  beginLogin(challenge, T0);
  assert.deepEqual(getStatus(challenge, T0 + CHALLENGE_TTL_MS - 1), {
    kind: "pending",
  });
  assert.deepEqual(getStatus(challenge, T0 + CHALLENGE_TTL_MS), {
    kind: "none",
  });

  const second = freshChallenge();
  beginLogin(second.challenge, T0);
  markReady(second.challenge, 9, T0 + 1000); // refreshes the TTL window
  assert.deepEqual(takeResult(second.challenge, T0 + 1000 + CHALLENGE_TTL_MS), {
    kind: "none",
  });
});

test("pending entries cannot be consumed as results", () => {
  resetBrowserLoginStore();
  const { challenge } = freshChallenge();
  beginLogin(challenge, T0);
  assert.deepEqual(takeResult(challenge, T0 + 10), { kind: "none" });
  // ...and taking does not destroy the pending entry.
  assert.deepEqual(getStatus(challenge, T0 + 11), { kind: "pending" });
});
