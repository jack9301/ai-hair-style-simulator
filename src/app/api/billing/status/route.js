import { NextResponse } from "next/server";
import { stripeKeyMode, isStripeConfigured } from "@/lib/secrets";
import { stripeMode } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Is this deployment set up to take real payments?
 *
 * The answer comes from the server, because the server is the only place
 * that can see the secret key — and because the browser cannot tell a live
 * checkout from a test one by looking at it. Both look perfect.
 *
 * Nothing secret is returned: only which mode the account is in and whether
 * the webhook that grants the credits is configured.
 */
export async function GET() {
  const mode = stripeKeyMode();

  return NextResponse.json({
    // "live" | "test" | "unset" | "placeholder" | "other"
    mode,
    // True when a checkout could be started at all.
    configured: isStripeConfigured(),
    // True when the credits will actually be granted once the money arrives.
    creditsWillBeGranted: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
    // The mode of the key the Stripe client was actually built with.
    //
    // This is not the same as `mode` above, and the difference matters. A
    // running server keeps the key it was given when it started: `mode` is
    // read from the environment now, `clientMode` was read when the module
    // was first loaded. A server that has been running since before the
    // key changed reports `mode: "live"` and `clientMode: "test"` — and it
    // then creates test-mode checkout sessions while believing it is live.
    clientMode: stripeMode,
  });
}
