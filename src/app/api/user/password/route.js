import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { prisma } from "@/lib/prisma";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/password";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Change, or set, the account password.
 *
 * Two cases, and the difference matters:
 *
 * - an account that already has a password has to prove it knows the old
 *   one, or anybody who finds a signed-in browser could take the account
 *   over;
 * - an account that has never had a password — one that signed in with
 *   Google — is *setting* one, and there is nothing to prove.
 *
 * Either way the new password goes through the same policy check, and the
 * account's session version is bumped so that a cookie stolen before the
 * change stops working. That signs the current browser out too, which is
 * why the response says so.
 */
export async function POST(req) {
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

    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
    const currentPassword =
      typeof body?.currentPassword === "string" ? body.currentPassword : "";

    const account = await prisma.user.findUnique({
      where: { id: user.id },
      select: { password: true },
    });
    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    const hasPassword = Boolean(account.password);

    if (hasPassword) {
      if (!currentPassword) {
        return NextResponse.json(
          { error: "Please enter your current password." },
          { status: 400 }
        );
      }
      const matches = await verifyPassword(currentPassword, account.password);
      if (!matches) {
        return NextResponse.json(
          { error: "That is not your current password." },
          { status: 403 }
        );
      }
    }

    const check = validatePassword(newPassword);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }

    const hashed = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashed,
        passwordChangedAt: new Date(),
        // Every session issued before this moment stops working — including
        // the one making this request.
        sessionVersion: { increment: 1 },
      },
    });

    return NextResponse.json({
      success: true,
      // The caller has to sign in again: the cookie it is holding was
      // invalidated by the version bump.
      signOutRequired: true,
      wasSet: hasPassword,
    });
  } catch (error) {
    console.error("[USER_PASSWORD]", error);
    return NextResponse.json(
      { error: "Could not change your password." },
      { status: 500 }
    );
  }
}
