import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { BillingService, WebhookSignatureError } from "@/lib/services/billing";

// Stripe webhook signature verification uses Node `crypto`; pin to the Node runtime
// so it always has access to Node crypto.
export const runtime = "nodejs";
// Webhooks must never be cached.
export const dynamic = "force-dynamic";

export async function POST(req) {
  const body = await req.text();
  const signature = (await headers()).get("Stripe-Signature");

  if (!signature) {
    return new NextResponse("Invalid signature", { status: 400 });
  }

  try {
    const result = await BillingService.handleWebhook(body, signature);
    return NextResponse.json(result);
  } catch (error) {
    // Don't forward the raw error — it can contain Stripe internals.
    console.error("[STRIPE_WEBHOOK]", error);

    // A signature that does not verify will never verify, however many times
    // it is delivered, so 400 is the honest answer.
    if (error instanceof WebhookSignatureError) {
      return new NextResponse("Invalid signature", { status: 400 });
    }

    // Anything else — a database that was briefly unreachable — has to be
    // retried, or the customer's credits are simply lost. Stripe does not
    // retry a 4xx, so this has to be a 5xx.
    return new NextResponse("Webhook processing failed", { status: 500 });
  }
}
