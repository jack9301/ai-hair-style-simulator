import { stripe } from "../stripe";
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

export const BillingService = {
  async createCheckoutSession(userId, planId) {
    // The plan table is an object literal, so `plans["constructor"]` and
    // friends are inherited properties rather than plans. The lookup has to
    // be an *own* property check, or a request for `"constructor"` walks
    // into the prototype chain and comes back with a plan that has no
    // credits and no price.
    const plan = Object.hasOwn(config.stripe.plans, planId)
      ? config.stripe.plans[planId]
      : null;
    if (!plan) throw new InvalidPlanError();

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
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
      success_url: `${config.auth.url}/pricing?success=true`,
      cancel_url: `${config.auth.url}/pricing?canceled=true`,
      // `planId` lets the webhook name the pack in the user's history
      // without having to ask Stripe what was bought.
      metadata: {
        userId,
        planId: plan.id,
        credits: plan.credits.toString(),
      },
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
