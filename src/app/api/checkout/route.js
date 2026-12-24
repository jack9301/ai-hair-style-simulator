import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import {
  BillingService,
  InvalidPlanError,
} from "@/lib/services/billing";
import { StripeConfigurationError } from "@/lib/stripe";
import config from "@/lib/config";

// Stripe SDK relies on Node APIs (crypto, http) under the hood; pin to Node runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized. Please sign in." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const planId = body?.planId;
    if (!planId || typeof planId !== "string") {
      return NextResponse.json({ error: "Missing planId parameter" }, { status: 400 });
    }

    // The plan table is an object literal, so `plans["constructor"]` is an
    // inherited property rather than a plan. Only an own property counts.
    if (!Object.hasOwn(config.stripe.plans, planId)) {
      return NextResponse.json({ error: "Invalid plan selected" }, { status: 400 });
    }

    const checkoutUrl = await BillingService.createCheckoutSession(user.id, planId);
    return NextResponse.json({ url: checkoutUrl });
  } catch (error) {
    // A pack that does not exist is the caller's mistake, not a fault.
    if (error instanceof InvalidPlanError) {
      return NextResponse.json({ error: "Invalid plan selected" }, { status: 400 });
    }

    // Stripe is not configured on this deployment. Nothing about the
    // customer is wrong, so the message must not ask them to try another
    // card — and the status has to say "not ready", not "broken".
    if (error instanceof StripeConfigurationError) {
      console.error("[CHECKOUT] Stripe is not configured on this deployment.");
      return NextResponse.json(
        { error: "Payments are not available right now. Please try again later." },
        { status: 503 }
      );
    }

    // The raw error message can contain Stripe internals — log it, don't forward it.
    console.error("Checkout route error:", error);
    return NextResponse.json(
      { error: "Unable to start checkout. Please try again." },
      { status: 500 }
    );
  }
}
