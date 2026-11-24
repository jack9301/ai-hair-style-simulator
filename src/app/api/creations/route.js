import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/require-user";
import { prisma } from "../../../lib/prisma";
import { isStale, retireStaleCreation } from "../../../lib/services/creations";
import { creationImageUrl } from "../../../lib/creation-image";
import { isMissingSchemaError } from "../../../lib/schema-errors";

/**
 * Every column of a creation except the finished picture.
 *
 * The picture is fetched on its own, from the image endpoint, so it is never
 * read out of the database here. A row's base64 image is megabytes; carrying
 * it in the answer meant the database had to hand it over first, and the
 * browser then had to parse it before it could show anything.
 */
const ONE_ROW = {
  id: true,
  userId: true,
  inputImage: true,
  gender: true,
  styleName: true,
  colorName: true,
  prompt: true,
  requestId: true,
  providerRequestId: true,
  status: true,
  creditCost: true,
  createTime: true,
  updateTime: true,
};

/** The single row, plus the character selection that produced it. */
const ONE_ROW_WITH_OPTIONS = { ...ONE_ROW, options: true };

/**
 * Fetch one creation with its selection, tolerating a database that has not
 * had the options column pushed yet — the answer then just lacks it, and the
 * Studio falls back to the style and colour ids the row has always had.
 */
async function findOneWithOptions(where) {
  try {
    return await prisma.hairStyle.findFirst({
      where,
      select: ONE_ROW_WITH_OPTIONS,
    });
  } catch (err) {
    if (!isMissingSchemaError(err)) throw err;
    return await prisma.hairStyle.findFirst({ where, select: ONE_ROW });
  }
}

export async function GET(req) {
  try {
    // The id is checked as well as the session: `userId: undefined` is not
    // "no user", it is "every user whose id is undefined", which would drop
    // the filter altogether and hand another person's photo back.
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (id) {
      let creation = await findOneWithOptions({ id, userId: user.id });
      if (!creation) {
        return new NextResponse("Not Found", { status: 404 });
      }

      if (isStale(creation)) {
        // Retire it and give the credits back — see the list branch below.
        await retireStaleCreation(creation);
        creation = await findOneWithOptions({ id, userId: user.id });
      }

      // The picture is not carried here either. It is fetched on its own,
      // from the image endpoint, so the detail view and the grid both get
      // it the same way.
      return NextResponse.json({
        ...creation,
        imageUrl: creationImageUrl(creation.id),
        inputUrl: creationImageUrl(creation.id, "input"),
      });
    }

    // 1. Fetch user's creations
    //
    // Neither image is carried here. `inputImage` is the original photo and
    // `resultImage` is the finished one, both stored inline as base64, and
    // a gallery of twenty generations was a single response of several
    // megabytes that took the better part of a minute to arrive. The list
    // carries the metadata; the pictures are fetched on their own, in
    // parallel, by the browser — which can then cache them.
    //
    // `options` — the character selection, a few hundred bytes — does come
    // along, so the detail view can say what was changed without a second
    // request. A database that has not had the column pushed yet simply
    // answers without it.
    let creations;
    try {
      creations = await prisma.hairStyle.findMany({
        where: { userId: user.id },
        orderBy: { createTime: "desc" },
        select: {
          id: true,
          userId: true,
          gender: true,
          styleName: true,
          colorName: true,
          prompt: true,
          requestId: true,
          status: true,
          creditCost: true,
          createTime: true,
          updateTime: true,
          options: true,
        },
      });
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      creations = await prisma.hairStyle.findMany({
        where: { userId: user.id },
        orderBy: { createTime: "desc" },
        select: {
          id: true,
          userId: true,
          gender: true,
          styleName: true,
          colorName: true,
          prompt: true,
          requestId: true,
          status: true,
          creditCost: true,
          createTime: true,
          updateTime: true,
        },
      });
    }

    // 2. Retire the ones that never finished.
    //
    // A generation that never came back was paid for and never delivered —
    // most likely the function was killed by the platform's timeout — so the
    // credits go back. The update is conditional on the row still being
    // "processing", so when two requests race, only the one that actually
    // retired the row refunds it.
    const stale = creations.filter(isStale);
    for (const creation of stale) {
      await retireStaleCreation(creation);
      creation.status = "failed";
    }

    return NextResponse.json(
      creations.map((creation) => ({
        ...creation,
        imageUrl: creationImageUrl(creation.id),
        inputUrl: creationImageUrl(creation.id, "input"),
      }))
    );
  } catch (error) {
    console.error("[CREATIONS_GET]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return new NextResponse("Missing creation ID", { status: 400 });
    }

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
    console.error("[CREATIONS_DELETE]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
