import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/require-user";
import { prisma } from "../../../../lib/prisma";
import { isStale, retireStaleCreation } from "../../../../lib/services/creations";

export async function GET(req, { params }) {
  try {
    // The id is checked as well as the session: `userId: undefined` is not
    // "no user", it is "every user whose id is undefined", which would drop
    // the filter altogether and hand another person's photo back.
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { id } = await params;

    let creation = await prisma.hairStyle.findFirst({
      where: { id, userId: user.id }
    });

    if (!creation) {
      return new NextResponse("Not Found", { status: 404 });
    }

    if (creation.status === "processing" && isStale(creation)) {
      // Retire it and give the credits back — see the list endpoint for why.
      await retireStaleCreation(creation);
      creation = await prisma.hairStyle.findFirst({
        where: { id, userId: user.id }
      });
    }

    return NextResponse.json(creation);
  } catch (error) {
    console.error("[CREATION_ID_GET]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}

export async function DELETE(req, { params }) {
  try {
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { id } = await params;

    const creation = await prisma.hairStyle.findFirst({
      where: { id, userId: user.id }
    });

    if (!creation) {
      return new NextResponse("Not Found", { status: 404 });
    }

    await prisma.hairStyle.delete({
      where: { id }
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[CREATION_ID_DELETE]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
