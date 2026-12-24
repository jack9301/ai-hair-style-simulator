// What each image provider can do.
//
// Pure data — no environment variables, no secrets — so this file is safe to
// import from a Client Component. The browser needs to know what the active
// provider supports: the set of aspect ratios it will accept, whether it can
// take a reference photo at all, and how long a prompt may be.
//
// These are the provider's limits, not the app's. A provider with a different
// set of shapes is a different entry here, and nothing else in the app has to
// change.

export const MINIMAX = {
  id: "minimax",
  label: "MiniMax",

  // MiniMax accepts a fixed set of ratios rather than arbitrary width and
  // height. Asking for a ratio the reference photo does not have makes the
  // provider re-frame the picture — and re-framing is what throws the face
  // away, because the subject can end up cropped out of the middle.
  aspectRatios: ["1:1", "16:9", "4:3", "3:2", "2:3", "3:4", "9:16", "21:9"],

  // Whether the provider can be given the user's own photo to work from.
  supportsReference: true,

  // MiniMax rejects prompts longer than this.
  promptMaxLength: 1500,

  // How long one call to the provider may take.
  //
  // The platform gives this function 60 seconds in all — it is on the Hobby
  // plan, and 60 seconds is the ceiling there — and the caller needs a few
  // of them for the row, the refund and the answer. What is left is the
  // generation's own budget.
  //
  // This number is deliberately above that budget, so the budget is what
  // actually binds. It used to be 45 seconds, which was *below* the budget
  // and therefore a second, tighter deadline on top of the platform's own:
  // the provider was aborted at 45 seconds while it was still working, on
  // requests that came back with a picture at 45.7, 49.5 and 51.6 seconds.
  // The client before the provider seam had no timeout at all, and let the
  // platform's 60 seconds be the only deadline.
  requestTimeoutMs: 55_000,
};

export const PROVIDER_CAPABILITIES = {
  minimax: MINIMAX,
};

/** The provider ids the app knows how to talk to. */
export const PROVIDER_IDS = Object.keys(PROVIDER_CAPABILITIES);

/**
 * Every ratio any provider offers.
 *
 * The browser cannot read which provider is active — that is the server's
 * business — so the picker starts from this list and replaces it with the
 * active provider's own as soon as the server answers.
 */
export const FALLBACK_ASPECT_RATIOS = [
  ...new Set(
    Object.values(PROVIDER_CAPABILITIES).flatMap((provider) => provider.aspectRatios)
  ),
];

/**
 * The prompt limit to assume before the server has answered.
 *
 * The browser cannot read the active provider's limits, so it starts from
 * the smallest one any provider offers — a limit that is too generous would
 * let the user write a prompt the server then refuses.
 */
export const FALLBACK_PROMPT_MAX_LENGTH = Math.min(
  ...Object.values(PROVIDER_CAPABILITIES).map((provider) => provider.promptMaxLength)
);
