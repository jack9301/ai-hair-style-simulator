import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { getUsageSummary, RANGE_IDS } from "@/lib/services/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Usage tab: a bucketed spend and balance series, plus the breakdowns.
 *
 * `?range=7d|30d|90d|all` and `?tz=Area/City`.
 *
 * The endpoint returns the *series*, never the raw ledger — "all time" over
 * a busy account would otherwise be thousands of rows of JSON, and the chart
 * cannot use more than a bucket's worth of each anyway.
 */
export async function GET(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requested = searchParams.get("range") || "30d";
    const range = RANGE_IDS.includes(requested) ? requested : "30d";
    const timeZone = searchParams.get("tz") || "UTC";

    const usage = await getUsageSummary(user.id, { range, timeZone });
    if (!usage) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, ...usage });
  } catch (error) {
    console.error("[USER_USAGE]", error);
    return NextResponse.json(
      { error: "Could not load your usage." },
      { status: 500 }
    );
  }
}
