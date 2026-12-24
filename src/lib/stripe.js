import Stripe from "stripe";
import config from "./config";
import { looksLikePlaceholder } from "./secrets";

/**
 * Thrown when this deployment cannot take a payment at all.
 *
 * Its own class, because it is the one failure that must not be reported as
 * "the card was declined": nothing is wrong with the customer, the server
 * simply has no working Stripe key. Telling a customer to try another card
 * when the problem is the server would send them round in circles.
 */
export class StripeConfigurationError extends Error {
  constructor(message = "Payments are not available on this deployment.") {
    super(message);
    this.name = "StripeConfigurationError";
  }
}

/**
 * The key this server will actually charge with.
 *
 * It comes from the config module, which read the environment once, when it
 * was first loaded. A server that has been running since before the key
 * changed keeps the old one — so this is deliberately the *snapshot*, not a
 * fresh read of `process.env`. The two can disagree, and when they do the
 * server believes it is live while it is charging in test mode.
 */
const secretKey = (config.stripe.secretKey || "").trim();

/**
 * Which Stripe account this deployment talks to.
 *
 * "live"   — `sk_live_…`. Real money moves.
 * "test"   — `sk_test_…`. Stripe is in test mode; no money moves.
 * "unset"  — no key at all.
 * "placeholder" — the shipped sample value.
 * "other"  — something is set, but it is not a Stripe secret key.
 */
export const stripeMode = (() => {
  if (!secretKey) return "unset";
  if (looksLikePlaceholder(secretKey)) return "placeholder";
  if (secretKey.startsWith("sk_live_")) return "live";
  if (secretKey.startsWith("sk_test_")) return "test";
  return "other";
})();

/**
 * The Stripe client.
 *
 * The placeholder key exists only so this module can be imported during a
 * build, where no secret is present — the Stripe SDK refuses to be
 * constructed without one. It is never a working key, and
 * `assertStripeConfigured` refuses to let a request through on it.
 */
export const stripe = new Stripe(
  secretKey || "sk_test_placeholder_key_for_build_purposes",
  {
    apiVersion: "2023-10-16",
  }
);

/**
 * Throw unless this deployment can actually take a payment.
 *
 * It asks about the key the client holds rather than about the environment,
 * so that a server holding a stale key is told the truth.
 *
 * @returns {string} the secret key, for the caller to use
 */
export function assertStripeConfigured() {
  if (stripeMode !== "live" && stripeMode !== "test") {
    throw new StripeConfigurationError();
  }
  return secretKey;
}
