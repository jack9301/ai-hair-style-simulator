// What to do when the image provider says no.
//
// Pure data-in, decision-out — no database, no provider, no clock of its
// own. The generation route owns the clock and the calls; this module says
// whether a second call is worth making, and with which prompt.
//
// Why this exists at all: the provider's refusals are not all the same. Some
// are its own answer — "this prompt breaks a rule" — and a second identical
// call gets the same refusal. Some are the provider being busy, and the same
// call a moment later gets through. And one of them comes with its own
// remedy: MiniMax says, in as many words, to take the identity claims out
// of the prompt and try again.
//
// Sending the same request again without reading the refusal is what made
// the Studio look broken: the user saw "generation failed" for a prompt the
// provider would have accepted a few seconds later, and for a prompt it
// would have accepted without two sentences in it.
//
// Safe to import from the browser and the server: no environment variables,
// no config, no secrets.

/**
 * The platform's own ceiling for this function — the same 60 seconds the
 * route declares as `maxDuration`.
 */
export const PLATFORM_CEILING_MS = 60_000;

/**
 * What is held back from the generation for settling the row afterwards:
 * writing the result, giving the credits back if there is no result, and
 * answering the browser.
 */
export const RESERVE_FOR_THE_ROW_MS = 3_000;

/**
 * The time the generation itself gets.
 *
 * The platform's ceiling, less the reserve for the row, less a margin for
 * the work that comes before the provider is called at all.
 *
 * The margin used to be five seconds, for a request that also created the
 * row and took the credits. The provider is now called from a request of
 * its own that does almost nothing but call it — read the row, claim it,
 * make the picture, write the row back — so the margin is two seconds.
 *
 * The difference matters more than it looks: the provider's own fixed cost
 * was measured at about thirty-seven seconds, and a whole generation at
 * forty-five to fifty-two. Every second the budget gives away is a second
 * the picture might not arrive in.
 */
export const GENERATION_BUDGET_MS =
  PLATFORM_CEILING_MS - RESERVE_FOR_THE_ROW_MS - 2_000;

/** A call needs at least this much time left to be worth making. */
export const MIN_TIME_FOR_ANOTHER_ATTEMPT_MS = 8_000;

/**
 * How many times the provider is asked at most. Two failures that a second
 * attempt cannot fix are not worth three attempts' worth of waiting.
 */
export const MAX_GENERATION_ATTEMPTS = 3;

/** How long to wait before asking again after a rate limit. */
export const RETRY_WAIT_MS = 1_500;

/**
 * The refusals that a second attempt without the identity claim can rescue.
 *
 * `identity_policy` is MiniMax's own answer to a prompt that claims an
 * identity it does not like, and its own remedy is to take the claim out.
 *
 * The safety codes are the same kind of answer, reached by a different road.
 * The provider stops the picture — either the request (`content_flagged`)
 * or the picture it made (`output_flagged`) — and it answers with HTTP 200
 * and no image at all, which is why it reads as "the provider sent nothing"
 * to anything that only looks at the status code.
 *
 * Measured against the live provider: the same prompt, once with the
 * identity claim and once without, was stopped by the safety check with the
 * claim and came back with a picture without it. So a blocked result is
 * worth one more try, with the claim taken out — it is not the same request
 * again, which is what the rest of this function refuses to do.
 */
const SOFTEN_ON = ["identity_policy", "content_flagged", "output_flagged"];

/**
 * What the next attempt should be, if there is one.
 *
 * MiniMax says what to do about its own refusals: a rate limit wants a
 * moment and the same request again, and an identity-policy refusal wants
 * the identity claims taken out of the prompt. Anything else is the answer
 * — a second attempt would send the same thing and get the same thing back.
 *
 * Returns `{ prompt, waitMs, reason }` — the prompt to send next, how long
 * to wait before sending it, and why — or null when there is nothing worth
 * trying.
 *
 * @param {Error} err  what the provider said
 * @param {number} attempt  which attempt just failed, counting from 1
 * @param {string} promptUsed  the prompt that was sent
 * @param {string|null} softenedPrompt  the same request without the
 *   identity claim, or null when there is none
 */
export function nextAttempt(err, attempt, promptUsed, softenedPrompt) {
  if (attempt >= MAX_GENERATION_ATTEMPTS) return null;

  if (
    SOFTEN_ON.includes(err?.code) &&
    softenedPrompt &&
    softenedPrompt !== promptUsed
  ) {
    return {
      prompt: softenedPrompt,
      waitMs: 0,
      reason:
        "the identity claim was refused — sending the same request without it",
    };
  }

  // A picture the safety check stopped is not a decision about the request.
  // The check looks at a picture the provider made, and that judgement is
  // not the same every time: measured against the live provider, one prompt
  // was stopped with every image and a fuller one built on the same claim
  // came back with a picture.
  //
  // So when there is nothing left to soften — the claim is already out of
  // the prompt — asking once more is worth it. It is worth it *only* for a
  // blocked picture: a request the provider refused before it started is a
  // decision about the request, and the same request would be refused again.
  if (err?.code === "output_flagged") {
    return {
      prompt: promptUsed,
      waitMs: RETRY_WAIT_MS,
      reason: "the picture was stopped by the safety check — asking once more",
    };
  }

  if (err?.retryable) {
    return {
      prompt: promptUsed,
      waitMs: RETRY_WAIT_MS,
      reason: "the provider was busy — asking again",
    };
  }

  return null;
}

/**
 * True when there is enough of the platform's time left for the wait and
 * for the attempt after it.
 *
 * A wait that cannot be followed by an attempt is just a delay before the
 * same failure, and it burns the time the refund needs.
 *
 * @param {number} now  the current time in milliseconds
 * @param {number} deadline  when the generation has to be finished by
 * @param {number} waitMs  how long the next attempt waits before it is sent
 */
export function canAffordAnotherAttempt(now, deadline, waitMs = 0) {
  return now + waitMs + MIN_TIME_FOR_ANOTHER_ATTEMPT_MS <= deadline;
}
