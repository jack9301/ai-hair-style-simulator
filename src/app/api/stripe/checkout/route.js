import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/require-user";
import {
  BillingService,
  InvalidPlanError,
} from "../../../../lib/services/billing";

// Stripe SDK relies on Node APIs (crypto, http) under the hood; pin to Node runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const planId = body?.planId;
    if (!planId || typeof planId !== "string") {
      return new NextResponse("Plan ID is required", { status: 400 });
    }

    const checkoutUrl = await BillingService.createCheckoutSession(user.id, planId);

    return NextResponse.json({ url: checkoutUrl });
  } catch (error) {
    // A pack that does not exist is the caller's mistake, not a fault.
    if (error instanceof InvalidPlanError) {
      return new NextResponse("Invalid plan selected", { status: 400 });
    }
    console.error("[STRIPE_CHECKOUT]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
