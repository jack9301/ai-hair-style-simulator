import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { prisma } from "@/lib/prisma";
import { isMissingSchemaError } from "@/lib/schema-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A copy of the account's own data.
 *
 * The images are deliberately left out. `inputImage` and `resultImage` are
 * base64 data URLs of the user's face, and an export that included them
 * would be a multi-megabyte download of the one thing nobody wants copied
 * off the platform. The metadata around them — which style, which colour,
 * when it was made, what it cost — is what an export is for.
 */
export async function GET() {
  try {
    const user = await requireUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // The columns every account has. The ones the dashboard added are read
    // separately, so an export still works on a database that predates it —
    // with the newer fields simply left out.
    const core = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        credits: true,
      },
    });
    if (!core) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    let extras = {};
    try {
      extras =
        (await prisma.user.findUnique({
          where: { id: user.id },
          select: {
            theme: true,
            preferredStyle: true,
            preferredColor: true,
            createdAt: true,
            passwordChangedAt: true,
          },
        })) ?? {};
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    const account = { ...core, ...extras };

    let transactions = [];
    let generations = [];

    try {
      transactions = await prisma.creditTransaction.findMany({
        where: { userId: user.id },
        select: {
          id: true,
          amount: true,
          type: true,
          note: true,
          reference: true,
          amountPaid: true,
          currency: true,
          createdAt: true,
        },
        orderBy: { id: "asc" },
      });
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    try {
      generations = await prisma.hairStyle.findMany({
        where: { userId: user.id },
        select: {
          id: true,
          gender: true,
          styleName: true,
          colorName: true,
          prompt: true,
          requestId: true,
          providerRequestId: true,
          status: true,
          creditCost: true,
          createTime: true,
        },
        orderBy: { createTime: "asc" },
      });
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    return NextResponse.json({
      success: true,
      exportedAt: new Date().toISOString(),
      account,
      creditTransactions: transactions,
      generations,
    });
  } catch (error) {
    console.error("[USER_EXPORT]", error);
    return NextResponse.json(
      { error: "Could not export your data." },
      { status: 500 }
    );
  }
}
