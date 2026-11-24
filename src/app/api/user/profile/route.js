import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The longest display name the app stores. */
const MAX_NAME_LENGTH = 80;

/**
 * Change the display name.
 *
 * The email address is deliberately not editable here: there is no mail
 * provider configured, so a changed address could not be verified, and
 * unverified changes are how accounts get locked out of their own recovery
 * path.
 */
export async function PATCH(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const name = typeof body?.name === "string" ? body.name.trim() : "";

    if (!name) {
      return NextResponse.json(
        { error: "Please enter a display name." },
        { status: 400 }
      );
    }
    if (name.length > MAX_NAME_LENGTH) {
      return NextResponse.json(
        { error: `Display name must be at most ${MAX_NAME_LENGTH} characters.` },
        { status: 400 }
      );
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { name },
      select: { name: true },
    });

    return NextResponse.json({ success: true, name: updated.name });
  } catch (error) {
    console.error("[USER_PROFILE]", error);
    return NextResponse.json(
      { error: "Could not save your profile." },
      { status: 500 }
    );
  }
}
