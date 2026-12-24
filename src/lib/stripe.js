import Stripe from "stripe";
import config from "./config";
import { isStripeConfigured, stripeKeyMode } from "./secrets";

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
 * Which Stripe account this deployment talks to: "live", "test" or "unset".
 *
 * Worth exporting: the checkout button can tell the customer whether they
 * are about to pay real money or take part in a rehearsal, and the billing
 * screen can say so too.
 */
export const stripeMode = stripeKeyMode();

const secretKey = (config.stripe.secretKey || "").trim();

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
 * @returns {string} the secret key, for the caller to use
 */
export function assertStripeConfigured() {
  if (!isStripeConfigured()) {
    throw new StripeConfigurationError();
  }
  return secretKey;
}
