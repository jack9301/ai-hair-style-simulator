import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/require-user";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The picture of one generation.
 *
 * The picture is stored in the database as a base64 data: URL, and the list
 * endpoint used to carry every one of them — so a gallery of twenty
 * generations was a single response of several megabytes, and it took the
 * better part of a minute to arrive. It is served here instead, one picture
 * at a time, so the browser can ask for them in parallel and keep them.
 *
 * The picture is the user's own face, so it is behind the session and
 * filtered by the account.
 */
export async function GET(req) {
  try {
    const user = await requireUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    // A row has two pictures: the finished one, and the original photo it
    // was made from. The finished one is the default; the original is asked
    // for by name.
    const wantInput = searchParams.get("source") === "input";

    if (!id) {
      return new NextResponse("Missing creation ID", { status: 400 });
    }

    const creation = await prisma.hairStyle.findFirst({
      where: { id, userId: user.id },
      select: wantInput ? { inputImage: true } : { resultImage: true },
    });

    const stored = wantInput ? creation?.inputImage : creation?.resultImage;

    if (!creation || !stored) {
      return new NextResponse("Not Found", { status: 404 });
    }

    // The stock-image fallback is a picture that already lives somewhere
    // else. Send the browser there rather than proxying it through here.
    if (!stored.startsWith("data:")) {
      return NextResponse.redirect(stored, 302);
    }

    const match = /^data:([^;,]*)((?:;[^,]*)*),(.*)$/s.exec(stored);
    if (!match) {
      return new NextResponse("Not Found", { status: 404 });
    }

    const mime = match[1] || "image/jpeg";
    const parameters = match[2] || "";
    const payload = match[3] || "";
    const bytes = parameters.includes(";base64")
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");

    if (!bytes.length) {
      return new NextResponse("Not Found", { status: 404 });
    }

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": mime,
        // The picture for a generation never changes, so the browser may
        // keep it for as long as it likes.
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch (error) {
    console.error("[CREATION_IMAGE_GET]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
