/**
 * A stand-in for the MiniMax provider, for tests that must not call it.
 *
 * The provider talks to a paid API with the server's credential, so a test
 * that exercised a route handler has to be able to say what the provider
 * answers — including how long it takes and whether it refuses.
 *
 * The module is replaced with a loader — see `prisma-loader.mjs` — so the
 * module under test is the real one, unmodified.
 */

import { MINIMAX } from "../../src/lib/ai/capabilities.js";

const state = {
  /** What the provider answers. */
  answer: null,
  /** Everything the provider was asked for, in order. */
  calls: [],
};

/** Set what the provider answers next. */
export function setProviderAnswer(answer) {
  state.answer = answer;
}

/** The calls the provider was asked for. */
export function getProviderCalls() {
  return state.calls;
}

/** Forget the calls. */
export function resetProvider() {
  state.answer = null;
  state.calls = [];
}

export const capabilities = MINIMAX;

export function isConfigured() {
  return true;
}

export async function generateHairstyleImage(request) {
  state.calls.push(request);

  const answer = state.answer;
  if (!answer) {
    throw new Error("The provider stub has no answer set.");
  }
  if (typeof answer === "function") {
    return answer(request);
  }
  if (answer.error) {
    throw answer.error;
  }

  return {
    requestId: answer.requestId || "stub_request",
    image: answer.image || "data:image/jpeg;base64,stub",
    format: "base64",
  };
}
