import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { getOverview } from "@/lib/services/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Overview tab: balance, tiles, recent activity, recent generations.
 *
 * The generations are read here rather than through `/api/creations`, which
 * returns every row the account has.
 */
export async function GET() {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const overview = await getOverview(user.id);
    if (!overview) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, ...overview });
  } catch (error) {
    console.error("[USER_OVERVIEW]", error);
    return NextResponse.json(
      { error: "Could not load your account overview." },
      { status: 500 }
    );
  }
}
