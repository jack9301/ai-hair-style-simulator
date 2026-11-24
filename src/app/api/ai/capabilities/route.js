import { NextResponse } from "next/server";
import { capabilities } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What the active image provider can do.
 *
 * The Studio has to offer the ratios the provider accepts, and the browser
 * cannot read the server's environment to find out which provider is
 * active — so it asks here.
 *
 * Only limits come back: no credentials, no configuration, no key. The list
 * of ratios is what the picker draws, and the server checks the ratio it is
 * given against the same list before it is used, so a stale answer here can
 * never make the app ask the provider for a shape it does not have.
 */
export async function GET() {
  try {
    const caps = capabilities();

    return NextResponse.json({
      provider: caps.id,
      aspectRatios: caps.aspectRatios,
      promptMaxLength: caps.promptMaxLength,
      supportsReference: caps.supportsReference,
    });
  } catch (err) {
    // A provider that is not configured is the server's problem, not the
    // user's — the picker falls back to its own list.
    console.error("[AI_CAPABILITIES]", err);
    return NextResponse.json(
      { error: "The image provider is not configured." },
      { status: 503 }
    );
  }
}
