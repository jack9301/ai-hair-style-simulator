/**
 * The checks for what the app does when the image provider refuses.
 *
 * Run it:
 *
 *     node scripts/test-generation-retry.mjs
 *
 * The module under test is pure decisions — no database, no provider, no
 * clock of its own — so the only loader it needs is the one that resolves
 * the extensionless specifiers Next allows and plain Node does not.
 */
import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const {
  canAffordAnotherAttempt,
  GENERATION_BUDGET_MS,
  MAX_GENERATION_ATTEMPTS,
  MIN_TIME_FOR_ANOTHER_ATTEMPT_MS,
  PLATFORM_CEILING_MS,
  RESERVE_FOR_THE_ROW_MS,
  RETRY_WAIT_MS,
  nextAttempt,
} = await import("../src/lib/ai/retry.js");

let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log("  FAIL " + name);
  }
}

/** An error shaped like the one the provider throws. */
function providerError(code, extra = {}) {
  return Object.assign(new Error(code), { code, provider: "minimax" }, extra);
}

const STRONG = "Use the person in the reference photo as the same identity. Keep their face.";
const SOFT = "Use the person in the reference photo as the subject of this picture. Keep their face.";

/* ── the identity-policy refusal has its own remedy ───────────────────── */

const identity = nextAttempt(providerError("identity_policy"), 1, STRONG, SOFT);
check("an identity-policy refusal is answered with the softened prompt",
  identity?.prompt === SOFT);
check("the softened prompt is sent without waiting",
  identity?.waitMs === 0);
check("the identity refusal says why it is trying again",
  typeof identity?.reason === "string" && identity.reason.length > 0);

check("an identity-policy refusal with nothing softer to send is not retried",
  nextAttempt(providerError("identity_policy"), 1, STRONG, null) === null);
check("the softened prompt is not sent twice",
  nextAttempt(providerError("identity_policy"), 2, SOFT, SOFT) === null);

/* ── a busy provider is worth asking again ────────────────────────────── */

const busy = nextAttempt(providerError("rate_limited", { retryable: true }), 1, STRONG, SOFT);
check("a busy provider is asked again with the same prompt",
  busy?.prompt === STRONG);
check("a busy provider is given a moment first",
  busy?.waitMs === RETRY_WAIT_MS);

const timeout = nextAttempt(providerError("timeout", { retryable: true }), 1, STRONG, null);
check("a timeout is asked again", timeout !== null);

/* ── a refusal with no remedy is the answer ───────────────────────────── */

// The safety refusals are the one kind that gets a second attempt, because
// the second attempt is not the same request: the identity claim comes out
// of the prompt. Measured against the live provider, the prompt with the
// claim and a build change was stopped by the safety check and the same
// prompt without the claim came back with a picture.
//
// A blocked *picture* is different from a refused *request*. The check looks
// at a picture the provider made, and that judgement is not the same every
// time — one prompt was stopped with every image while a fuller one built
// on the same claim came back with a picture. So when there is nothing left
// to soften, asking once more with the same prompt is still worth it.
//
// Everything else is the answer: sending the same request again would get
// the same thing back.

check("a safety refusal is answered with the softened prompt",
  nextAttempt(providerError("content_flagged"), 1, STRONG, SOFT)?.prompt === SOFT);
check("a blocked picture is answered with the softened prompt",
  nextAttempt(providerError("output_flagged"), 1, STRONG, SOFT)?.prompt === SOFT);
check("a safety refusal with nothing softer to send is not retried",
  nextAttempt(providerError("content_flagged"), 1, STRONG, null) === null);
check("a blocked picture with nothing softer to send is asked once more",
  nextAttempt(providerError("output_flagged"), 1, SOFT, SOFT)?.prompt === SOFT);
check("a blocked picture with nothing softer to send waits first",
  nextAttempt(providerError("output_flagged"), 1, SOFT, SOFT)?.waitMs > 0);
check("a rejected key is not retried",
  nextAttempt(providerError("invalid_key"), 1, STRONG, SOFT) === null);
check("an unknown failure is not retried",
  nextAttempt(providerError("something_new"), 1, STRONG, SOFT) === null);
check("a plain error is not retried",
  nextAttempt(new Error("boom"), 1, STRONG, SOFT) === null);

/* ── the attempts are bounded ─────────────────────────────────────────── */

check("the last attempt is the last attempt",
  nextAttempt(providerError("rate_limited", { retryable: true }), MAX_GENERATION_ATTEMPTS, STRONG, null) === null);
check("there is more than one attempt",
  MAX_GENERATION_ATTEMPTS >= 2);
check("the identity remedy is still available on the second attempt",
  nextAttempt(providerError("identity_policy"), 2, STRONG, SOFT)?.prompt === SOFT);

/* ── the identity remedy wins over the busy one ───────────────────────── */

const both = nextAttempt(
  providerError("identity_policy", { retryable: true }),
  1,
  STRONG,
  SOFT
);
check("the identity remedy wins when both apply", both?.prompt === SOFT);

/* ── there has to be time left for another attempt ────────────────────── */

const now = 1_000_000;
check("there is time for another attempt when the deadline is far away",
  canAffordAnotherAttempt(now, now + 60_000) === true);
check("there is no time for another attempt at the deadline",
  canAffordAnotherAttempt(now, now) === false);
check("there is no time for another attempt just under the limit",
  canAffordAnotherAttempt(now, now + MIN_TIME_FOR_ANOTHER_ATTEMPT_MS - 1) === false);
check("there is exactly time for another attempt at the limit",
  canAffordAnotherAttempt(now, now + MIN_TIME_FOR_ANOTHER_ATTEMPT_MS) === true);
check("a wait that eats the time rules the attempt out",
  canAffordAnotherAttempt(now, now + MIN_TIME_FOR_ANOTHER_ATTEMPT_MS, RETRY_WAIT_MS) === false);
check("a short wait still leaves room for the attempt",
  canAffordAnotherAttempt(now, now + MIN_TIME_FOR_ANOTHER_ATTEMPT_MS + RETRY_WAIT_MS, RETRY_WAIT_MS) === true);

/* ── the budget fits inside the platform's own ceiling ─────────────────── */

check("the generation plus the row's reserve fits in the platform's ceiling",
  GENERATION_BUDGET_MS + RESERVE_FOR_THE_ROW_MS <= PLATFORM_CEILING_MS);
check("there is room in the budget for more than one attempt",
  GENERATION_BUDGET_MS > MIN_TIME_FOR_ANOTHER_ATTEMPT_MS * 2);
check("the reserve is worth keeping",
  RESERVE_FOR_THE_ROW_MS > 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
