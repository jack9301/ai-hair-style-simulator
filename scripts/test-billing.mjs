/**
 * Test the Stripe billing path: the checkout it starts, the credits a
 * purchase grants, and the credits a refund takes back.
 *
 * The last of those is the one worth pinning down. A purchase that is
 * refunded and a purchase that is disputed both leave money in the Stripe
 * account and no money in ours, so the credits that were paid for it have
 * to go back too — and a refund that arrives twice, or a refund followed by
 * a dispute, must not take them back twice.
 *
 *   node scripts/test-billing.mjs
 */

import { register } from "node:module";

// The base URL has to be set before the config module is loaded: the config
// reads it at import time, and the trailing slash it used to keep is what
// produced a "//pricing" redirect for a customer who had just paid.
process.env.NEXTAUTH_URL = "https://example.com/";

// The webhook path refuses to run without a signing secret — it is the one
// check that stands between a forged webhook and free credits.
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";

const { setPrismaHandler } = await import("./lib/prisma-stub.mjs");

register("./lib/prisma-loader.mjs", import.meta.url);

const { stripe, setStripeConfigured } = await import("./lib/stripe-stub.mjs");
const {
  BillingService,
  InvalidPlanError,
} = await import("../src/lib/services/billing.js");
const { deductCredits } = await import("../src/lib/services/user.js");

/* ── The harness ───────────────────────────────────────────────────────── */

let failures = 0;

function check(label, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  if (!same) failures += 1;
  console.log(
    `  ${same ? "pass" : "FAIL"}  ${label}` +
      (same
        ? ""
        : `\n        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`)
  );
}

/** The account and the ledger the stub answers from. */
const db = {
  user: { id: "u1", email: "jo@example.com", credits: 100, stripeCustomerId: null },
  ledger: [],
};

function reset({ credits = 100, stripeCustomerId = null } = {}) {
  db.user = {
    id: "u1",
    email: "jo@example.com",
    credits,
    stripeCustomerId,
  };
  db.ledger = [];
}

setPrismaHandler({
  "user.findUnique": async ({ where, select }) => {
    if (where.id !== db.user.id) return null;
    if (!select) return { ...db.user };
    const out = {};
    for (const key of Object.keys(select)) out[key] = db.user[key];
    return out;
  },

  "user.update": async ({ data }) => {
    if (data.credits?.increment !== undefined) {
      db.user.credits += data.credits.increment;
    }
    if (data.credits?.decrement !== undefined) {
      db.user.credits -= data.credits.decrement;
    }
    if (data.stripeCustomerId !== undefined) {
      db.user.stripeCustomerId = data.stripeCustomerId;
    }
    return { ...db.user };
  },

  "user.updateMany": async ({ where, data }) => {
    const gte = where.credits?.gte;
    if (gte !== undefined && db.user.credits < gte) return { count: 0 };
    db.user.credits -= data.credits.decrement;
    return { count: 1 };
  },

  "creditTransaction.findUnique": async ({ where }) => {
    return db.ledger.find((row) => row.reference === where.reference) ?? null;
  },

  "creditTransaction.create": async ({ data }) => {
    const row = { id: db.ledger.length + 1, ...data };
    db.ledger.push(row);
    return row;
  },

  "creditTransaction.findMany": async ({ where }) => {
    const prefix = where.reference?.startsWith;
    if (!prefix) return [];
    return db.ledger
      .filter(
        (row) => typeof row.reference === "string" && row.reference.startsWith(prefix)
      )
      .map(({ amount }) => ({ amount }));
  },
});

/** The session the checkout asked Stripe for. */
let captured = null;

stripe.checkout.sessions.create = async (params) => {
  captured = params;
  return { id: "cs_test_1", url: "https://checkout.stripe.com/pay/cs_test_1" };
};

stripe.customers.retrieve = async (id) => ({ id });
stripe.customers.create = async () => ({ id: "cus_new" });
stripe.paymentIntents.retrieve = async (id) => ({
  id,
  metadata: { userId: "u1", planId: "basic", credits: "1000" },
});
stripe.charges.retrieve = async (id) => ({ id, payment_intent: "pi_1" });

/** The event the next webhook delivery carries. */
let event = null;
stripe.webhooks.constructEvent = () => event;

const PURCHASE = {
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_test_1",
      payment_status: "paid",
      amount_total: 500,
      currency: "usd",
      customer: "cus_new",
      metadata: { userId: "u1", planId: "basic", credits: "1000" },
    },
  },
};

const refund = (amountRefunded, amount = 500) => ({
  type: "charge.refunded",
  data: {
    object: {
      id: "ch_test_1",
      payment_intent: "pi_1",
      amount,
      amount_refunded: amountRefunded,
    },
  },
});

/* ── The cases ─────────────────────────────────────────────────────────── */

console.log("The checkout it starts");
{
  reset();
  captured = null;

  const url = await BillingService.createCheckoutSession("u1", "basic");

  check("the customer is sent to Stripe", url, "https://checkout.stripe.com/pay/cs_test_1");
  check("the session names the account", captured.client_reference_id, "u1");
  check("the metadata names the pack", captured.metadata.planId, "basic");
  check("the metadata names the credits", captured.metadata.credits, "1000");
  // The payment methods are the Dashboard's business. Pinning them here is
  // what made the checkout page offer a card and nothing else — and Stripe
  // has since removed `payment_method_types` from the API, so pinning it
  // would fail every purchase outright on a newer API version.
  check(
    "the checkout does not pin the payment methods",
    "payment_method_types" in captured,
    false
  );
  check(
    "the payment intent carries the same metadata",
    captured.payment_intent_data.metadata.userId,
    "u1"
  );
  check("a customer was made", captured.customer, "cus_new");
  check("the customer was stored on the account", db.user.stripeCustomerId, "cus_new");
  check(
    "the success url has no double slash",
    captured.success_url.includes("//pricing"),
    false
  );
  check(
    "the success url names the session",
    captured.success_url.includes("{CHECKOUT_SESSION_ID}"),
    true
  );
  check(
    "the success url is on the site",
    captured.success_url.startsWith("https://example.com/pricing"),
    true
  );
}

console.log("\nAn account with a customer already keeps it");
{
  reset({ stripeCustomerId: "cus_existing" });
  captured = null;

  await BillingService.createCheckoutSession("u1", "basic");

  check("the existing customer is used", captured.customer, "cus_existing");
  check("the customer was not replaced", db.user.stripeCustomerId, "cus_existing");
}

console.log("\nA pack that does not exist is refused");
{
  reset();
  let thrown = null;
  try {
    await BillingService.createCheckoutSession("u1", "constructor");
  } catch (err) {
    thrown = err;
  }
  check("it is an InvalidPlanError", thrown instanceof InvalidPlanError, true);
}

console.log("\nA deployment with no Stripe key refuses to start a checkout");
{
  reset();
  setStripeConfigured(false);
  let thrown = null;
  try {
    await BillingService.createCheckoutSession("u1", "basic");
  } catch (err) {
    thrown = err;
  }
  setStripeConfigured(true);
  check("it throws", thrown !== null, true);
  check(
    "and it says what it is",
    thrown?.name,
    "StripeConfigurationError"
  );
}

console.log("\nA paid purchase grants the credits");
{
  reset({ credits: 100 });
  event = PURCHASE;

  const result = await BillingService.handleWebhook("body", "signature");

  check("the purchase was applied", result.success, true);
  check("the credits were added", db.user.credits, 1100);
  check("the ledger names the session", db.ledger[0].reference, "stripe:cs_test_1");
  check("the ledger records what was paid", db.ledger[0].amountPaid, 500);
  check("the ledger records the currency", db.ledger[0].currency, "usd");
}

console.log("\nThe same purchase delivered twice grants them once");
{
  reset({ credits: 100 });
  event = PURCHASE;

  await BillingService.handleWebhook("body", "signature");
  const second = await BillingService.handleWebhook("body", "signature");

  check("the credits were added once", db.user.credits, 1100);
  check("the second delivery is a duplicate", second.duplicate, true);
  check("the ledger has one purchase row", db.ledger.length, 1);
}

console.log("\nAn unpaid session grants nothing");
{
  reset({ credits: 100 });
  event = {
    ...PURCHASE,
    data: {
      object: { ...PURCHASE.data.object, payment_status: "unpaid" },
    },
  };

  const result = await BillingService.handleWebhook("body", "signature");

  check("it was ignored", result.ignored, true);
  check("the reason is recorded", result.reason, "not_paid");
  check("no credits were added", db.user.credits, 100);
}

console.log("\nA refund takes the credits back");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  event = refund(500);
  const result = await BillingService.handleWebhook("body", "signature");

  check("the refund was applied", result.success, true);
  check("the credits were taken back", db.user.credits, 100);
  check("the ledger has the negative row", db.ledger.at(-1).amount, -1000);
  check(
    "the ledger row is a refund",
    db.ledger.at(-1).type,
    "refund"
  );
}

console.log("\nThe same refund delivered twice takes them back once");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  event = refund(500);
  await BillingService.handleWebhook("body", "signature");
  const second = await BillingService.handleWebhook("body", "signature");

  check("the credits were taken back once", db.user.credits, 100);
  check("the second delivery is a duplicate", second.duplicate, true);
  check("the ledger has one refund row", db.ledger.length, 2);
}

console.log("\nA partial refund takes the matching share");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  event = refund(250);
  await BillingService.handleWebhook("body", "signature");

  check("half the credits were taken back", db.user.credits, 600);
  check("the ledger row is half the pack", db.ledger.at(-1).amount, -500);
}

console.log("\nA refund after a partial refund only takes the rest");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  await BillingService.handleWebhook("body", "signature");
  event = refund(250);
  await BillingService.handleWebhook("body", "signature");
  event = refund(500);
  await BillingService.handleWebhook("body", "signature");

  check("the credits were taken back once", db.user.credits, 100);
  check(
    "the ledger did not take them back twice",
    db.ledger.filter((row) => row.type === "refund").length,
    2
  );
  check(
    "the second refund took the rest",
    db.ledger.at(-1).amount,
    -500
  );
}

console.log("\nA dispute takes the credits back");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  event = {
    type: "charge.dispute.created",
    data: {
      object: {
        id: "dp_test_1",
        charge: "ch_test_1",
        payment_intent: "pi_1",
        amount: 500,
      },
    },
  };
  const result = await BillingService.handleWebhook("body", "signature");

  check("the dispute was applied", result.success, true);
  check("the credits were taken back", db.user.credits, 100);
  check("the ledger has the negative row", db.ledger.at(-1).amount, -1000);
}

console.log("\nA dispute after a refund does not take the credits twice");
{
  reset({ credits: 100 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  event = refund(250);
  await BillingService.handleWebhook("body", "signature");

  event = {
    type: "charge.dispute.created",
    data: {
      object: {
        id: "dp_test_1",
        charge: "ch_test_1",
        payment_intent: "pi_1",
        amount: 500,
      },
    },
  };
  await BillingService.handleWebhook("body", "signature");

  check("the credits were taken back once", db.user.credits, 100);
  check(
    "the ledger took them back once in total",
    db.ledger.filter((row) => row.type === "refund").reduce(
      (sum, row) => sum + row.amount,
      0
    ),
    -1000
  );
}

console.log("\nA refund of credits that were already spent takes the balance negative");
{
  reset({ credits: 10 });
  event = PURCHASE;
  await BillingService.handleWebhook("body", "signature");

  // The customer spends the pack before the refund arrives.
  await deductCredits("u1", 1000, { reference: "gen:1" });
  check("the pack was spent", db.user.credits, 10);

  event = refund(500);
  let thrown = null;
  try {
    await BillingService.handleWebhook("body", "signature");
  } catch (err) {
    thrown = err;
  }

  check("it did not throw", thrown, null);
  check("the balance went negative", db.user.credits, 10 - 1000);
}

console.log("");
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log("Every check passed.");
}
