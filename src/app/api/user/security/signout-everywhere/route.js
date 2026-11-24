import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * End every session that has been issued.
 *
 * A session cookie is a signed JWT, so there is no server-side record of
 * it to delete — which is why "list the active devices" is not possible.
 * What *is* possible is to make every issued cookie stop working: the
 * account carries a `sessionVersion`, the cookie carries the version it was
 * minted with, and the two are compared on every request.
 *
 * Bumping the version therefore signs out every device at once — including
 * the one making this request, which is why the response says so.
 */
export async function POST() {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { sessionVersion: { increment: 1 } },
    });

    return NextResponse.json({ success: true, signOutRequired: true });
  } catch (error) {
    console.error("[USER_SIGNOUT_EVERYWHERE]", error);
    return NextResponse.json(
      { error: "Could not sign out your other sessions." },
      { status: 500 }
    );
  }
}
