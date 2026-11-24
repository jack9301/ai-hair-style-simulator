import { NextResponse } from "next/server";
import { requireUser } from "@/lib/require-user";
import { prisma } from "@/lib/prisma";
import { THEME_IDS, HAIR_STYLE_IDS, HAIR_COLOR_IDS } from "@/lib/hairstyle-options";
import { validateSelection, hairIdsFor } from "@/lib/character-prompt";
import { isMissingSchemaError } from "@/lib/schema-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Save the theme, the default hairstyle and colour, and the character
 * selection the Studio opens on.
 *
 * Every value is checked against the same list the picker offers and the
 * Studio uses. A value the app does not know would render as the default
 * palette, or as an empty dropdown, so it is rejected rather than stored.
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

    const data = {};

    if (body?.theme !== undefined) {
      const theme = body.theme === null ? "default" : body.theme;
      if (typeof theme !== "string" || !THEME_IDS.includes(theme)) {
        return NextResponse.json({ error: "Unknown theme." }, { status: 400 });
      }
      data.theme = theme;
    }

    if (body?.preferredStyle !== undefined) {
      const style = body.preferredStyle;
      if (style !== null && (typeof style !== "string" || !HAIR_STYLE_IDS.includes(style))) {
        return NextResponse.json(
          { error: "Unknown hairstyle." },
          { status: 400 }
        );
      }
      data.preferredStyle = style;
    }

    if (body?.preferredColor !== undefined) {
      const color = body.preferredColor;
      if (color !== null && (typeof color !== "string" || !HAIR_COLOR_IDS.includes(color))) {
        return NextResponse.json(
          { error: "Unknown hair colour." },
          { status: 400 }
        );
      }
      data.preferredColor = color;
    }

    if (body?.preferredOptions !== undefined) {
      if (body.preferredOptions === null) {
        data.preferredOptions = null;
      } else {
        // The selection is validated against the catalogue — the ids are
        // normalised, the forbidden combinations refused — before it is
        // stored, so what comes back out is always something the Studio can
        // open on.
        const checked = validateSelection(body.preferredOptions);
        if (!checked.ok) {
          return NextResponse.json({ error: checked.error }, { status: 400 });
        }
        data.preferredOptions = checked.selection;

        // The legacy style and colour fields are kept in step with the hair
        // part of the selection, so anything still reading them — the
        // session token, until it carries the selection — sees the same
        // hair. A hair left at "keep as it is" clears them.
        const ids = hairIdsFor(checked.selection);
        if (data.preferredStyle === undefined) data.preferredStyle = ids.styleName;
        if (data.preferredColor === undefined) data.preferredColor = ids.colorName;
      }
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "Nothing to save." },
        { status: 400 }
      );
    }

    let updated;
    try {
      updated = await prisma.user.update({
        where: { id: user.id },
        data,
        select: {
          theme: true,
          preferredStyle: true,
          preferredColor: true,
          preferredOptions: true,
        },
      });
    } catch (err) {
      // A database that has not had the preferredOptions column pushed yet
      // still saves the rest — the selection is what is dropped.
      if (!isMissingSchemaError(err) || data.preferredOptions === undefined) throw err;
      const rest = { ...data };
      delete rest.preferredOptions;
      updated = await prisma.user.update({
        where: { id: user.id },
        data: rest,
        select: { theme: true, preferredStyle: true, preferredColor: true },
      });
    }

    return NextResponse.json({ success: true, ...updated });
  } catch (error) {
    console.error("[USER_PREFERENCES]", error);
    return NextResponse.json(
      { error: "Could not save your preferences." },
      { status: 500 }
    );
  }
}
