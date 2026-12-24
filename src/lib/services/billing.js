import { stripe, assertStripeConfigured } from "../stripe";
import config from "../config";
import { prisma } from "../prisma";
import { applyCreditChange, CREDIT_TYPES } from "./user";

/**
 * The webhook signature did not verify.
 *
 * Distinct from every other failure, because it is the one Stripe should NOT
 * retry: the payload will never become valid, and retrying it just makes
 * noise.
 */
export class WebhookSignatureError extends Error {
  constructor(message = "Invalid webhook signature") {
    super(message);
    this.name = "WebhookSignatureError";
  }
}

/**
 * The server is not configured to verify webhooks at all.
 *
 * This one is the opposite of a signature mismatch: the payload may be
 * perfectly good, and the only thing missing is `STRIPE_WEBHOOK_SECRET` on
 * the deployment. It must NOT be answered with a 4xx, because Stripe treats
 * a 4xx as final — the customer's card is already charged and their credits
 * would never arrive, with nothing in the log but a line saying the
 * signature was wrong.
 */
export class WebhookConfigurationError extends Error {
  constructor(message = "STRIPE_WEBHOOK_SECRET is not configured") {
    super(message);
    this.name = "WebhookConfigurationError";
  }
}

/**
 * The requested plan is not one of the credit packs.
 *
 * A distinct class rather than a message, because it is the one failure the
 * caller should answer with a 400 — "that pack does not exist" is the
 * caller's mistake, not a server fault, and answering 500 would hide it
 * behind "please try again".
 */
export class InvalidPlanError extends Error {
  constructor(message = "Invalid plan selected") {
    super(message);
    this.name = "InvalidPlanError";
  }
}

/**
 * The prefix every credit taken back for a returned payment shares.
 *
 * A charge has one pool of "credits already given back", and a refund and a
 * dispute both draw from it. Keeping them in one pool is what stops a refund
 * followed by a dispute from taking the credits twice.
 */
const MONEY_BACK_PREFIX = "stripe-moneyback";

/**
 * Find the account and the Stripe customer this purchase belongs to.
 *
 * Reusing one customer per account rather than letting Stripe make a new one
 * for every checkout keeps the customer list in the Stripe dashboard
 * meaningful, and it is what a Customer Portal or a refund needs to work
 * later.
 */
async function resolveCustomer(userId) {
  let user = null;
  try {
    user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, stripeCustomerId: true },
    });
  } catch (err) {
    // A database that has not been pushed yet may not have the
    // `stripeCustomerId` column at all. The purchase must still go through —
    // it just cannot be filed under a Stripe customer.
    console.warn("[billing] could not read the account for a customer:", err?.message);
    return { customer: null, email: null };
  }

  if (!user) {
    return { customer: null, email: null };
  }

  if (user.stripeCustomerId) {
    try {
      await stripe.customers.retrieve(user.stripeCustomerId);
      return { customer: user.stripeCustomerId, email: user.email };
    } catch (err) {
      // The customer was deleted in Stripe. A new one is made below.
      console.warn(
        "[billing] the stored Stripe customer is gone, making a new one:",
        err?.message
      );
    }
  }

  try {
    const created = await stripe.customers.create({
      email: user.email ?? undefined,
      metadata: { userId },
    });

    await prisma.user.update({
      where: { id: userId },
      data: { stripeCustomerId: created.id },
    });

    return { customer: created.id, email: user.email };
  } catch (err) {
    // Not being able to file the sale under a customer is no reason to refuse
    // the sale. The checkout goes ahead without one.
    console.warn("[billing] could not create a Stripe customer:", err?.message);
    return { customer: null, email: user.email };
  }
}

/**
 * Read who bought what from a PaymentIntent.
 *
 * The metadata is written onto the PaymentIntent when the checkout is
 * created, because a `charge.refunded` webhook carries the charge — and the
 * charge's PaymentIntent — but not the checkout session, and the session's
 * metadata is where the purchase details live.
 */
async function resolvePurchase(paymentIntentId) {
  const id =
    typeof paymentIntentId === "string"
      ? paymentIntentId
      : paymentIntentId?.id ?? null;

  if (!id) return null;

  try {
    const intent = await stripe.paymentIntents.retrieve(id);
    const userId = intent.metadata?.userId;
    const credits = parseInt(intent.metadata?.credits || "0", 10);
    if (!userId || !(credits > 0)) return null;
    return { userId, credits };
  } catch (err) {
    console.warn("[billing] could not read the PaymentIntent:", err?.message);
    return null;
  }
}

/**
 * How many credits have already been taken back for one charge.
 *
 * The answer is the sum of the ledger rows filed under the charge, which is
 * why the reference carries the charge id: the ledger is the record of what
 * has been given back, and asking the ledger is the only way to know.
 */
async function alreadyRevoked(chargeId) {
  const rows = await prisma.creditTransaction.findMany({
    where: { reference: { startsWith: `${MONEY_BACK_PREFIX}:${chargeId}:` } },
    select: { amount: true },
  });

  // The rows are negative, so the sum is negative; the revoked amount is its
  // opposite.
  return Math.abs(rows.reduce((total, row) => total + row.amount, 0));
}

/**
 * Take credits back for money that came back to Stripe.
 *
 * A refund or a dispute means the business does not have the customer's money
 * any more, so the credits that were paid for it are gone too. Leaving them
 * in the account would be free credits.
 *
 * The balance may go below zero here, deliberately: the ordinary debit
 * refuses to go negative, but a customer who has already spent the credits
 * and then gets a refund still owes them.
 */
async function revokeCredits({ userId, target, reference, note }) {
  const revoked = await alreadyRevoked(reference.chargeId);
  const delta = target - revoked;

  if (delta <= 0) {
    // Already given back — this is a repeat delivery of the same event.
    return { revoked: 0, duplicate: true };
  }

  const result = await applyCreditChange(userId, {
    amount: -delta,
    type: CREDIT_TYPES.REFUND,
    note,
    reference: reference.value,
    allowNegative: true,
  });

  return { revoked: result.applied ? delta : 0, duplicate: !result.applied };
}

/**
 * Handle a refund or a dispute: the money came back, so the credits do too.
 */
async function handleMoneyBack(kind, object) {
  const isRefund = kind === "refund";

  // A dispute carries the charge it is about; a refund is the charge itself.
  const chargeId = isRefund ? object.id : object.charge;
  if (!chargeId) {
    return { success: false, ignored: true, reason: "no_charge" };
  }

  let paymentIntentId = object.payment_intent ?? null;

  if (!paymentIntentId) {
    // Older dispute payloads do not carry the PaymentIntent. The charge
    // does.
    try {
      const charge = await stripe.charges.retrieve(chargeId);
      paymentIntentId = charge.payment_intent;
    } catch (err) {
      console.warn("[billing] could not read the charge:", err?.message);
      return { success: false, ignored: true, reason: "charge_unreadable" };
    }
  }

  const purchase = await resolvePurchase(paymentIntentId);
  if (!purchase) {
    return { success: false, ignored: true, reason: "no_metadata" };
  }

  const charged = object.amount ?? 0;
  const refunded = isRefund ? object.amount_refunded ?? 0 : 0;

  // A dispute takes the whole payment back. A refund takes the part of it
  // that came back — a partial refund gives back part of the credits.
  const target = isRefund
    ? charged > 0
      ? Math.round((purchase.credits * refunded) / charged)
      : purchase.credits
    : purchase.credits;

  const reference = {
    chargeId,
    value: isRefund
      ? `${MONEY_BACK_PREFIX}:${chargeId}:refund:${refunded}`
      : `${MONEY_BACK_PREFIX}:${chargeId}:dispute:${object.id}`,
  };

  const outcome = await revokeCredits({
    userId: purchase.userId,
    target,
    reference,
    note: isRefund
      ? "Purchase refunded — credits returned"
      : "Purchase disputed — credits returned",
  });

  return {
    success: true,
    userId: purchase.userId,
    revoked: outcome.revoked,
    duplicate: outcome.duplicate,
  };
}

export const BillingService = {
  async createCheckoutSession(userId, planId) {
    // No Stripe key means no checkout. Saying so plainly beats letting the
    // Stripe SDK fail with an authentication error.
    assertStripeConfigured();

    // The plan table is an object literal, so `plans["constructor"]` and
    // friends are inherited properties rather than plans. The lookup has to
    // be an *own* property check, or a request for `"constructor"` walks
    // into the prototype chain and comes back with a plan that has no
    // credits and no price.
    const plan = Object.hasOwn(config.stripe.plans, planId)
      ? config.stripe.plans[planId]
      : null;
    if (!plan) throw new InvalidPlanError();

    const { customer, email } = await resolveCustomer(userId);

    const metadata = {
      userId,
      planId: plan.id,
      credits: plan.credits.toString(),
    };

    const session = await stripe.checkout.sessions.create({
      // Which payment methods the customer may use is decided by the Stripe
      // Dashboard, not here.
      //
      // This used to ask for `payment_method_types: ["card"]`, and that is
      // the whole reason the checkout page offered a card and nothing else:
      // the list is an allowlist, so it excluded PayPal, Link and every
      // other method the account has switched on — including the European
      // ones Stripe had already marked active.
      //
      // Leaving the parameter off lets Checkout show the methods enabled on
      // the account, filtered for the customer and the currency. It also
      // keeps working: Stripe has deprecated `payment_method_types` and
      // since removed it from the API, so on a newer API version this
      // request would fail every purchase with a 400.
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `${plan.name}`,
              description: `Purchase ${plan.credits} credits to perform AI generations.`,
            },
            unit_amount: plan.price,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      // The session id comes back in the URL so the success page can name
      // the purchase that was made.
      success_url: `${config.auth.url}/pricing?success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.auth.url}/pricing?canceled=true`,
      // The user id on the session, so a session can be traced back to the
      // account without reading the metadata.
      client_reference_id: userId,
      ...(customer
        ? { customer }
        : email
          ? { customer_email: email }
          : {}),
      // The metadata is repeated on the PaymentIntent because a refund
      // arrives as a charge, and a charge knows nothing about the checkout
      // session it came from.
      payment_intent_data: { metadata },
      // `planId` lets the webhook name the pack in the user's history
      // without having to ask Stripe what was bought.
      metadata,
    });

    return session.url;
  },

  async handleWebhook(body, signature) {
    // A missing secret is a configuration failure, not a bad signature, and
    // the two need opposite answers. `constructEvent` throws a TypeError
    // when the secret is not a string, so the secret is checked first —
    // otherwise a missing environment variable would be reported as a
    // forged webhook and the customer would be charged for nothing.
    if (!config.stripe.webhookSecret) {
      throw new WebhookConfigurationError();
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        body,
        signature,
        config.stripe.webhookSecret
      );
    } catch (err) {
      throw new WebhookSignatureError(err?.message);
    }

    // Money that came back to Stripe: a refund, or a dispute.
    if (event.type === "charge.refunded") {
      return await handleMoneyBack("refund", event.data.object);
    }

    if (event.type === "charge.dispute.created") {
      return await handleMoneyBack("dispute", event.data.object);
    }

    // Two events describe the same purchase. The card was already taken by
    // the time `completed` arrives, but a delayed payment method sends
    // `completed` first and `async_payment_succeeded` when the money
    // arrives. Both carry the same session id, so the ledger's reference
    // makes the second one a no-op.
    const isPurchase =
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded";

    if (!isPurchase) {
      return { success: false, ignored: true, reason: event.type };
    }

    const session = event.data.object;

    // A session that was not paid for is not a purchase. Crediting it would
    // hand out free credits for a checkout the customer abandoned.
    if (session.payment_status !== "paid") {
      return { success: false, ignored: true, reason: "not_paid" };
    }

    const userId = session.metadata?.userId;
    const credits = parseInt(session.metadata?.credits || "0", 10);

    if (!userId || !(credits > 0)) {
      return { success: false, ignored: true, reason: "no_metadata" };
    }

    const planId = session.metadata?.planId;
    const plan =
      planId && Object.hasOwn(config.stripe.plans, planId)
        ? config.stripe.plans[planId]
        : null;
    const note = plan
      ? `${plan.name} · ${credits.toLocaleString("en-US")} credits`
      : `${credits.toLocaleString("en-US")} credits`;

    // The checkout session id is stable across every delivery and every
    // event type Stripe sends for that order, which makes it the right
    // idempotency key: a retried webhook credits once.
    const result = await applyCreditChange(userId, {
      amount: credits,
      type: CREDIT_TYPES.PURCHASE,
      note,
      reference: `stripe:${session.id}`,
      amountPaid: session.amount_total ?? null,
      currency: session.currency ?? null,
    });

    // The Stripe customer is the anchor a future Customer Portal and any
    // recurring billing would need.
    if (session.customer) {
      try {
        await prisma.user.update({
          where: { id: userId },
          data: { stripeCustomerId: String(session.customer) },
        });
      } catch (err) {
        // The credits are already granted; not being able to remember the
        // customer is worth a log line, not a failed webhook.
        console.warn("[billing] could not store the Stripe customer id:", err?.message);
      }
    }

    return {
      success: true,
      userId,
      credits,
      duplicate: !result.applied,
    };
  },
};
