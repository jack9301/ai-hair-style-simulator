import { NextResponse } from "next/server";
import { headers } from "next/headers";
import {
  BillingService,
  WebhookConfigurationError,
  WebhookSignatureError,
} from "@/lib/services/billing";

// Stripe webhook signature verification uses Node `crypto`; pin to the Node runtime
// so it always has access to Node crypto.
export const runtime = "nodejs";
// Webhooks must never be cached.
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const body = await req.text();
    const headersList = await headers();
    const signature = headersList.get("stripe-signature");

    if (!signature) {
      return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 });
    }

    const result = await BillingService.handleWebhook(body, signature);
    return NextResponse.json(result);
  } catch (error) {
    // Don't forward the raw error — it can contain Stripe internals.
    console.error("Stripe webhook processing error:", error);

    // A signature that does not verify will never verify, however many times
    // it is delivered, so 400 is the honest answer.
    if (error instanceof WebhookSignatureError) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    // The deployment has no signing secret, so a perfectly good webhook
    // cannot be verified. This is NOT a 4xx: Stripe treats a 4xx as final
    // and stops retrying, and the customer has already been charged — the
    // credits would never arrive. 500 keeps Stripe retrying.
    if (error instanceof WebhookConfigurationError) {
      console.error(
        "[STRIPE_WEBHOOK] STRIPE_WEBHOOK_SECRET is not set on this deployment. " +
          "Purchases are being charged but no credits are being granted."
      );
      return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
    }

    // Anything else has to be retried, or the customer's credits are lost.
    // Stripe does not retry a 4xx.
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
