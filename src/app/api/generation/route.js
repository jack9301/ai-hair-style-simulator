import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/require-user";
import { prisma } from "../../../lib/prisma";
import {
  InsufficientCreditsError,
  UserService,
} from "../../../lib/services/user";
import config from "../../../lib/config";
import { capabilities, GenerationError, isGenerationConfigured } from "../../../lib/ai";
import { resolveAspectRatio } from "../../../lib/aspect-ratio";
import {
  MAX_INPUT_IMAGE_LENGTH,
  MAX_PROMPT_LENGTH,
} from "../../../lib/security";
import {
  validateSelection,
  buildCharacterPrompt,
  hairIdsFor,
  PromptTooLongError,
} from "../../../lib/character-prompt";
import { isMissingSchemaError } from "../../../lib/schema-errors";

// This request creates the generation: the row, the prompt and the charge.
// It does not ask the provider for anything.
//
// 60 seconds is the ceiling on the Hobby plan, and this project is on the
// Hobby plan. That is why the picture is made in a request of its own — the
// provider's own fixed cost was measured at about thirty-seven seconds, and
// a whole generation at forty-five to fifty-two, which does not fit in the
// same sixty seconds as the sign-in and the two database writes.
export const maxDuration = 60;

/**
 * The reference image has to be a JPEG or PNG data: URL.
 *
 * MiniMax takes the picture inline as base64, so there is no remote host to
 * allow here any more — and no chance of the app being pointed at a URL
 * somebody else controls.
 */
function isValidInputImage(value) {
  if (typeof value !== "string" || !value || value.length > MAX_INPUT_IMAGE_LENGTH) {
    return false;
  }
  return /^data:image\/(jpeg|png);base64,/i.test(value);
}

export async function POST(req) {
  try {
    const user = await requireUser();
    if (!user?.id) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return new NextResponse("Invalid request body", { status: 400 });
    }
    const { inputImage, gender, styleName, colorName, customPrompt, options, aspectRatio: requestedRatio } = body;

    if (!inputImage) {
      return new NextResponse("Input face image is required", { status: 400 });
    }

    if (!isValidInputImage(inputImage)) {
      return new NextResponse("Input face image is invalid", { status: 400 });
    }

    const providerCapabilities = capabilities();

    // Construct detailed prompt for AI style simulator
    const cleanGender = gender || "unisex";
    const genderWord = cleanGender === "unisex" ? "" : cleanGender;
    const trimmedPrompt =
      typeof customPrompt === "string" ? customPrompt.slice(0, MAX_PROMPT_LENGTH) : "";

    // A request may carry the full character selection — hair, clothes,
    // shoes, accessories, pose, expression, background, build — instead of
    // just a style and a colour. The ids are checked against the catalogue
    // before they touch anything, and every failure is a 400 that costs no
    // credits. The client sends ids only; the prompt fragments are rendered
    // here, so a hand-written request cannot invent its own instructions.
    let selection = null;
    if (options !== undefined && options !== null) {
      const checked = validateSelection(options);
      if (!checked.ok) {
        return NextResponse.json({ error: checked.error }, { status: 400 });
      }
      selection = checked.selection;
    }

    let cleanPrompt;
    let cleanStyle;
    let cleanColor;
    let framing = null;

    if (selection) {
      // The keep-list is derived from what the selection changes: picking a
      // pose stops the prompt asking for the same pose, so the two cannot
      // contradict each other.
      let built;
      try {
        built = buildCharacterPrompt({
          selection,
          genderWord,
          customPrompt: trimmedPrompt,
          maxPromptLength: providerCapabilities.promptMaxLength,
        });
      } catch (err) {
        if (err instanceof PromptTooLongError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        throw err;
      }
      cleanPrompt = built.prompt;
      framing = built.framing;
      // The row's style and colour columns keep being written — the
      // dashboard's usage breakdown groups by them.
      const ids = hairIdsFor(selection);
      cleanStyle = ids.styleName || "short";
      cleanColor = ids.colorName || "black";
    } else {
      const cleanStyleLegacy = styleName || "short";
      const cleanColorLegacy = colorName || "black";
      cleanStyle = cleanStyleLegacy;
      cleanColor = cleanColorLegacy;
      const userPrompt = trimmedPrompt
        ? ` Additional detail: ${trimmedPrompt}.`
        : "";

      // Keep the legacy hair-only path in the same direct edit language as
      // the full character builder. It describes an edit to the supplied
      // photo, not a new portrait, and it does not repeat a keep instruction
      // for every attribute.
      cleanPrompt =
        `Edit the supplied reference photo of the same ${genderWord ? `${genderWord} ` : ""}person. ` +
        `Change their hair to a ${cleanColorLegacy} ${cleanStyleLegacy} hairstyle, replacing their current hair completely.` +
        `${userPrompt} ` +
        "Keep the original head position, camera angle, pose, facial expression, framing and background. " +
        "Preserve their identity, facial structure and skin tone. Leave every unrequested detail unchanged.";
    }

    // The shape of the result follows the shape of the photo, so the provider
    // does not have to crop the face out of the frame to fit a square —
    // unless the chosen pose asks for a wider frame, or the user picked a
    // ratio of their own.
    //
    // Which ratios exist belongs to the provider, so the browser sends the
    // size of the picture and the server does the matching — a provider with
    // a different set of shapes cannot be asked for one it does not have.
    // A ratio the user chose wins over both, because it is the one they
    // asked for; one the provider does not have is refused in favour of the
    // shape the photo already has.
    const aspectRatio = resolveAspectRatio(
      requestedRatio,
      body.sourceWidth,
      body.sourceHeight,
      providerCapabilities.aspectRatios,
      framing
    );

    // A request is served by the stock-image fallback when the server has no
    // usable provider credential. That is not a real generation, so it must
    // never cost the user credits — otherwise an unconfigured server silently
    // charges every user for a fake result.
    const willUseMock = !isGenerationConfigured();
    const cost = willUseMock ? 0 : config.ai.generationCost || 18;

    // ---------------------------------------------------------------------
    // 1. Write the row first.
    //
    // The old order created the row *after* the provider had answered, with a
    // terminal status. Two things went wrong with that: no row was ever in
    // "processing" state, so the code that retires a stuck generation never
    // fired; and a request killed at the platform's timeout left the user
    // 18 credits poorer with no row for anything to refund against.
    // ---------------------------------------------------------------------
    const rowData = {
      userId: user.id,
      inputImage,
      resultImage: "",
      gender: cleanGender,
      styleName: cleanStyle,
      colorName: cleanColor,
      prompt: cleanPrompt,
      // Minted here rather than taken from the provider, so it is unique
      // whatever the provider does — and so the provider's own id can be
      // kept separately.
      requestId: `gen_${crypto.randomUUID()}`,
      status: "processing",
      creditCost: cost,
    };

    let creation;
    try {
      creation = await prisma.hairStyle.create({
        data: {
          ...rowData,
          options: selection,
          // The shape of the picture the user asked for. It lives on the row
          // for the same reason the prompt does: the attempt is a different
          // request, and it has to make the picture the create request said
          // it would make. A row made before the column existed has no
          // aspectRatio, and the attempt falls back to a square.
          aspectRatio,
        },
        // Only the id is needed. An unrestricted create returns every model
        // column in its RETURNING clause, including columns the database may
        // not have yet; selecting the id keeps the fallback below genuinely
        // independent of aspectRatio.
        select: { id: true },
      });
    } catch (err) {
      // A database that has not had the new columns pushed yet still
      // generates — the prompt already describes the whole selection, so the
      // picture comes out the same; what is dropped is the structured
      // selection, and the browser sends the shape back with each attempt.
      if (!isMissingSchemaError(err)) throw err;
      creation = await prisma.hairStyle.create({
        data: rowData,
        select: { id: true },
      });
    }

    // Keep the exact selection and rendered instruction next to each other.
    // If a picker choice is missing, this is where that becomes visible:
    // there cannot be a background replacement without background.scene.
    console.info(
      `[GENERATION] created ${creation.id} (ratio ${aspectRatio}, prompt ${cleanPrompt.length} chars), selection ${JSON.stringify(selection)}:`,
      cleanPrompt
    );

    // ---------------------------------------------------------------------
    // 2. Charge for it.
    //
    // The charge is recorded in the credit ledger under a reference derived
    // from the creation, so a refund for the same generation can only ever
    // happen once — no matter which path triggers it.
    // ---------------------------------------------------------------------
    if (cost > 0) {
      try {
        await UserService.deductCredits(user.id, cost, {
          type: "generation",
          note: `${cleanColor} ${cleanStyle}`,
          reference: `gen:${creation.id}`,
        });
      } catch (err) {
        // The row was created moments ago and holds no balance, so it can go.
        await prisma.hairStyle
          .delete({ where: { id: creation.id } })
          .catch(() => {});

        if (err instanceof InsufficientCreditsError) {
          return NextResponse.json(
            {
              error:
                "Insufficient credits. Please purchase a credit pack on the pricing page.",
            },
            { status: 402 }
          );
        }
        throw err;
      }
    }

    // 3. Hand the work to the attempt.
    //
    // The provider is slow — its own fixed cost was measured at about
    // thirty-seven seconds, and a whole generation at forty-five to
    // fifty-two — and the platform this app runs on gives a request sixty
    // seconds in all. Asking for the picture *inside* this request means the
    // setup work and the provider share the same sixty seconds, and the
    // picture loses.
    //
    // So this request stops here. It has done the work that has to happen
    // once: the row exists, the prompt is on it, the credits are taken. The
    // browser then asks `/api/generation/run`, which does almost nothing
    // except call the provider — so the provider gets a request to itself.
    //
    // The answer is 202: the generation is accepted and is under way, and
    // the picture arrives a moment later.
    return NextResponse.json(
      {
        id: creation.id,
        status: "processing",
        aspectRatio,
        // Whether the credits were taken. In mock mode — no provider
        // credential on the server — nothing is charged.
        charged: cost > 0,
      },
      { status: 202 }
    );
  } catch (error) {
    // A provider that is misconfigured — an unknown name in AI_PROVIDER —
    // says so in words rather than as a stack trace.
    if (error instanceof GenerationError) {
      console.error("[GENERATION_POST]", error);
      return NextResponse.json(
        { error: error.message },
        { status: error.status || 500 }
      );
    }
    console.error("[GENERATION_POST]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
