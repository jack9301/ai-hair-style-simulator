// MiniMax image generation.
//
// SERVER ONLY — this module talks to MiniMax with the server's API key. It
// must never be imported from a Client Component.
//
// MiniMax's image model works synchronously: one request returns the finished
// image. There is no job queue to poll and no callback to wait for, so the
// whole submit/poll/webhook dance the previous provider needed is gone.
//
// The key is read from the environment *inside* this module and is not a
// parameter of anything here. That is deliberate: it makes it impossible for
// a value that came from a request — or from a user's account — to reach the
// provider's credentials.

import { GenerationError } from "../errors";
import { MINIMAX } from "../capabilities";
import { looksLikePlaceholder } from "../../secrets";

/**
 * Where MiniMax's API lives.
 *
 * MiniMax runs two isolated platforms and the keys do not cross between them:
 * a key from platform.minimax.cn only works against api.minimax.cn, and a key
 * from platform.minimax.io only works against api.minimax.io. Sending a key
 * to the wrong host gets `base_resp.status_code: 2049, "invalid api key"`.
 *
 * The default is the China platform. Override it with MINIMAX_API_BASE_URL
 * if your key comes from the international one.
 */
const DEFAULT_BASE_URL = "https://api.minimax.cn";

/** The image model. `image-01` is the one that accepts a reference image. */
const DEFAULT_MODEL = "image-01";

/**
 * How long to wait for MiniMax before giving up on the call.
 *
 * The platform's own ceiling is 60 seconds (`maxDuration` on the route), and
 * a request that is killed at that ceiling never gets to settle its own row:
 * the creation is left "processing", the user has been charged, and the
 * credits are only given back when something later notices the row — which,
 * without the sweep on the dashboard, might be never.
 *
 * So the call is given a deadline of its own, comfortably inside the
 * platform's. A timeout is caught like any other provider failure: the row
 * is settled as failed and the credits go straight back.
 */
const REQUEST_TIMEOUT_MS = 45_000;

/**
 * MiniMax reports its own error codes inside the response body, and it
 * answers HTTP 200 even when the request failed. These are the codes worth
 * translating — the raw `status_msg` for the rest is already descriptive
 * and is passed through untouched.
 *
 * The list is MiniMax's own published table
 * (platform.minimax.io/docs/api-reference/errorcode). Two of them used to be
 * wrong here, and both wrong in a way that sent the user looking in the
 * wrong place: `2013` is "invalid input parameters", not a rejected key, and
 * `1026`/`1027` are the content-safety codes — the ones a prompt about
 * changing a person's body or clothes is most likely to earn.
 */
const ERROR_CODE_MESSAGES = {
  1000: {
    message: "MiniMax had an unknown error. Please try again.",
    code: "unknown_error",
  },
  // "request timeout" — MiniMax gave up on its own side.
  1001: {
    message: "MiniMax's own request timed out. Please try again.",
    code: "provider_timeout",
  },
  // "Rate limit triggered, please try again later"
  1002: {
    message: "MiniMax's rate limit was reached. Please wait a moment and try again.",
    code: "rate_limited",
  },
  // "Account authentication failed, please check if the API Key is correct"
  1004: {
    message: "MiniMax rejected the API key. Check that the key is correct.",
    code: "invalid_key",
  },
  // "Insufficient account balance"
  1008: {
    message: "The MiniMax account has no credit left.",
    code: "insufficient_balance",
  },
  // "internal error"
  1024: {
    message: "MiniMax had an internal error. Please try again.",
    code: "provider_error",
  },
  // "input content flagged as sensitive"
  1026: {
    message:
      "MiniMax's safety check flagged the request. Remove the more sensitive details — a revealing outfit, a body change — and try again.",
    code: "content_flagged",
  },
  // "output content flagged as sensitive"
  1027: {
    message:
      "MiniMax's safety check blocked the picture it produced. Try a different set of options.",
    code: "output_flagged",
  },
  // "conn limit"
  1041: {
    message: "MiniMax's connection limit was reached. Please try again.",
    code: "conn_limit",
  },
  // "invisible character ratio limit"
  1042: {
    message:
      "The prompt contains characters MiniMax will not accept. Please change the wording and try again.",
    code: "invalid_characters",
  },
  // "rate limit exceeded (task concurrency)"
  1045: {
    message:
      "MiniMax is already working on your other requests. Please wait for them to finish.",
    code: "task_concurrency",
  },
  // "prompt rejected by identity policy"
  1046: {
    message:
      "MiniMax's identity policy rejected the request. Please try again.",
    code: "identity_policy",
  },
  // "Invalid input parameters, please check if the parameters are filled in as required"
  2013: {
    message:
      "MiniMax rejected the request parameters. The prompt may be longer than the provider accepts.",
    code: "invalid_parameters",
  },
  // "empty input"
  2014: {
    message: "MiniMax received an empty request. Please try again.",
    code: "empty_input",
  },
  // "model is not exist"
  2022: {
    message: "MiniMax does not know the image model. Check the model name.",
    code: "unknown_model",
  },
  // "invalid api key" — in practice this is almost always the key being sent
  // to the other platform, because the two do not share keys.
  2045: {
    message:
      "MiniMax's rate limit was exceeded by sending requests too quickly. Please try again.",
    code: "rate_growth_limit",
  },
  2049: {
    message:
      "MiniMax rejected the API key. A key from platform.minimax.cn only works against api.minimax.cn — check MINIMAX_API_BASE_URL.",
    code: "invalid_key",
  },
  // "insufficient credit"
  2053: {
    message: "The MiniMax account has no credit left.",
    code: "insufficient_credit",
  },
  // "The server cluster is currently under high load"
  2064: {
    message: "MiniMax's servers are under heavy load. Please try again in a moment.",
    code: "server_busy",
  },
  // "The request timed out while processing"
  2066: {
    message: "MiniMax timed out while processing the request. Please try again.",
    code: "provider_timeout",
  },
  // "The current plan tier does not support this model"
  2068: {
    message: "The current MiniMax plan does not support this image model.",
    code: "model_not_supported",
  },
  // "model is no longer available"
  2069: {
    message: "MiniMax no longer offers this image model.",
    code: "model_unavailable",
  },
};

/**
 * The codes worth trying again for.
 *
 * Each of these says, in MiniMax's own words, what to do: wait for the rate
 * limit, come back later for the busy server, try again for the timeout.
 * They are the failures that a second attempt can fix.
 */
const RETRYABLE_CODES = new Set([
  "rate_limited",
  "rate_growth_limit",
  "task_concurrency",
  "server_busy",
  "provider_error",
  "provider_timeout",
  "unknown_error",
]);

/** The capabilities this provider advertises. */
export const capabilities = MINIMAX;

/**
 * True when the server has a key it can actually use.
 *
 * The provider owns the question, because only the provider knows what its
 * own credential looks like and where it has to live.
 */
export function isConfigured() {
  return !looksLikePlaceholder(process.env.MINIMAX_API_KEY);
}

/**
 * Work out the MIME type of a base64 image by looking at its first bytes.
 *
 * MiniMax returns the raw base64 payload without saying what format it is,
 * and the data: URL has to carry the right MIME type or the browser will not
 * render it.
 */
function detectImageMime(base64) {
  if (base64.startsWith("iVBORw0KGgo")) return "image/png"; // PNG signature
  if (base64.startsWith("/9j/")) return "image/jpeg"; // JPEG signature
  return "image/jpeg";
}

/** Turn MiniMax's base64 payload into a data: URL the browser can render. */
function toDataUrl(base64) {
  // Some deployments hand back a complete data: URL rather than raw base64.
  if (base64.startsWith("data:")) return base64;
  return `data:${detectImageMime(base64)};base64,${base64}`;
}

/**
 * Generate one image from a prompt and a reference image.
 *
 * The reference image is the person's own photo, and MiniMax's
 * `subject_reference` with type "character" is what keeps their face, their
 * features and their background in the result while the hairstyle changes.
 * MiniMax accepts one reference per request, so only one is sent.
 *
 * Returns `{ requestId, image, format }`. `image` is a data: URL, so it stays
 * valid for as long as the row that stores it exists — MiniMax's own image
 * URLs expire after a day, which would leave the gallery full of broken
 * images.
 *
 * Throws a GenerationError on any failure.
 */
export async function generateHairstyleImage({
  prompt,
  inputImage,
  aspectRatio = "1:1",
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  const apiKey = process.env.MINIMAX_API_KEY;

  if (!apiKey || !String(apiKey).trim()) {
    throw new GenerationError("No MiniMax API key is configured.", {
      status: 503,
      code: "missing_key",
      provider: MINIMAX.id,
    });
  }
  if (!inputImage) {
    throw new GenerationError("No input image was supplied.", {
      status: 400,
      code: "missing_input",
      provider: MINIMAX.id,
    });
  }

  const baseUrl = (process.env.MINIMAX_API_BASE_URL || DEFAULT_BASE_URL).replace(
    /\/+$/,
    ""
  );
  const model = process.env.MINIMAX_IMAGE_MODEL || DEFAULT_MODEL;

  // The provider only accepts a fixed set of ratios. Anything else is a
  // mistake on our side rather than something to pass on, so it falls back
  // to a square rather than being rejected by the API.
  const ratios = MINIMAX.aspectRatios;
  const ratio = ratios.includes(String(aspectRatio).trim())
    ? String(aspectRatio).trim()
    : "1:1";

  const body = {
    model,
    prompt: String(prompt).slice(0, MINIMAX.promptMaxLength),
    aspect_ratio: ratio,
    n: 1,
    response_format: "base64",
    // The prompt already says exactly what must be preserved — the face, the
    // features, the background. The optimiser rewrites prompts, which would
    // throw those instructions away.
    prompt_optimizer: false,
    subject_reference: [{ type: "character", image_file: inputImage }],
  };

  let res;
  try {
    res = await fetch(`${baseUrl}/v1/image_generation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      cache: "no-store",
      // A deadline of its own, so a provider that never answers is handled
      // here rather than by the platform killing the whole function.
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    throw new GenerationError(
      timedOut
        ? "MiniMax did not answer in time."
        : `Could not reach MiniMax: ${err.message}`,
      {
        status: 502,
        code: timedOut ? "timeout" : "unreachable",
        provider: MINIMAX.id,
        // A provider that was busy, or that did not answer, may well answer
        // the next time — if there is still time to ask.
        retryable: timedOut,
      }
    );
  }

  if (res.status === 401 || res.status === 403) {
    // The *server's* key was rejected, not the user's session. A 401 here
    // would tell the browser that the user is not signed in — which is
    // false, and which would make every client treat a server-side fault
    // as a sign-in problem.
    throw new GenerationError("MiniMax rejected the API key.", {
      status: 502,
      code: "invalid_key",
      provider: MINIMAX.id,
    });
  }
  if (res.status === 429) {
    throw new GenerationError("MiniMax rate limit reached. Please try again shortly.", {
      status: 429,
      code: "rate_limited",
      provider: MINIMAX.id,
    });
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const message =
      payload?.base_resp?.status_msg ||
      payload?.message ||
      `MiniMax returned HTTP ${res.status}.`;
    throw new GenerationError(message, {
      status: 502,
      code: "request_failed",
      provider: MINIMAX.id,
    });
  }

  // MiniMax reports business-level failures inside a 200 response — including
  // a rejected API key, which does not come back as an HTTP 401.
  const statusCode = payload?.base_resp?.status_code;
  if (statusCode !== undefined && Number(statusCode) !== 0) {
    const known = ERROR_CODE_MESSAGES[Number(statusCode)];
    throw new GenerationError(
      known?.message ||
        payload?.base_resp?.status_msg ||
        "MiniMax could not generate that image.",
      {
        status: 502,
        code: known?.code || "business_error",
        provider: MINIMAX.id,
        providerCode: Number(statusCode),
        retryable: RETRYABLE_CODES.has(known?.code),
      }
    );
  }

  const requestId = payload?.id || `minimax_${Date.now()}`;

  // `image_base64` is an array of images; older API revisions hand back a
  // bare string instead, so accept both.
  const rawBase64 = payload?.data?.image_base64;
  const base64 = Array.isArray(rawBase64) ? rawBase64[0] : rawBase64;
  if (base64) {
    return { requestId, image: toDataUrl(base64), format: "base64" };
  }

  const rawUrls = payload?.data?.image_urls;
  const imageUrl = Array.isArray(rawUrls) ? rawUrls[0] : rawUrls;
  if (imageUrl && /^https:\/\//i.test(imageUrl)) {
    return { requestId, image: imageUrl, format: "url" };
  }

  // No image, but the request itself was fine. MiniMax counts the images
  // it blocked in `metadata.failed_count` — a request can come back
  // perfectly successful and still have produced nothing, because every
  // picture was stopped by the content-safety check. That is a different
  // answer from "the provider sent nothing", and it is the one the user
  // needs: the options, not the connection, are the problem.
  const blocked = Number(payload?.metadata?.failed_count || 0);
  if (blocked > 0) {
    throw new GenerationError(
      `MiniMax's safety check blocked the picture it produced (${blocked} image${
        blocked === 1 ? "" : "s"
      } stopped). Try a different set of options.`,
      {
        status: 502,
        code: "output_flagged",
        provider: MINIMAX.id,
        providerCode: 1027,
      }
    );
  }

  throw new GenerationError("MiniMax returned no image.", {
    status: 502,
    code: "no_image",
    provider: MINIMAX.id,
  });
}
