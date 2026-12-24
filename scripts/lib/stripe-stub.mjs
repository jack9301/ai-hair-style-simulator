/**
 * A stand-in for `src/lib/stripe.js`, for tests that must not call Stripe.
 *
 * The methods are writable: a test replaces the one it cares about and
 * leaves the rest to fail loudly if the code under test reaches for them.
 */

/** A method that was not stubbed by the test. */
function notStubbed(name) {
  return async () => {
    throw new Error(`The stripe stub has no handler for ${name}`);
  };
}

export const stripe = {
  checkout: {
    sessions: {
      create: notStubbed("stripe.checkout.sessions.create"),
    },
  },
  customers: {
    retrieve: notStubbed("stripe.customers.retrieve"),
    create: notStubbed("stripe.customers.create"),
  },
  paymentIntents: {
    retrieve: notStubbed("stripe.paymentIntents.retrieve"),
  },
  charges: {
    retrieve: notStubbed("stripe.charges.retrieve"),
  },
  webhooks: {
    constructEvent: notStubbed("stripe.webhooks.constructEvent"),
  },
};

/**
 * Whether the stubbed deployment counts as configured.
 *
 * The test flips this to check that a deployment with no Stripe key says so
 * rather than sending the customer to Stripe anyway.
 */
export const state = { configured: true };

export function setStripeConfigured(configured) {
  state.configured = configured;
}

export function assertStripeConfigured() {
  if (!state.configured) {
    throw new StripeConfigurationError();
  }
  return "sk_test_stub";
}

export class StripeConfigurationError extends Error {
  constructor(message = "Payments are not available on this deployment.") {
    super(message);
    this.name = "StripeConfigurationError";
  }
}

export const stripeMode = "test";
