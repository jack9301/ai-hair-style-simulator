import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/require-user";
import { prisma } from "../../../../lib/prisma";
import { refundGeneration } from "../../../../lib/services/user";
import {
  capabilities,
  generateHairstyleImage,
  GenerationError,
  isGenerationConfigured,
} from "../../../../lib/ai";
import { isSafeImageUrl } from "../../../../lib/security";
import {
  canAffordAnotherAttempt,
  GENERATION_BUDGET_MS,
  MAX_GENERATION_ATTEMPTS,
  nextAttempt,
} from "../../../../lib/ai/retry";
import { softenIdentityClaim } from "../../../../lib/character-prompt";
import { creationImageUrl } from "../../../../lib/creation-image";
import { isMissingSchemaError } from "../../../../lib/schema-errors";

// The attempt is the one request that talks to the provider, so it is the
// one that needs the platform's whole window. The setup — the session, the
// row, the charge — happens in the request before this one, and takes about
// half a second; this request only reads the row back and writes the
// result.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * The stock pictures, for a server with no provider credential.
 *
 * Nothing is charged for these — the create request knows the provider is
 * not configured and charges nothing — so they are a stand-in rather than a
 * product.
 */
const FALLBACK_HAIRSTYLES = [
  "https://images.unsplash.com/photo-1494790108377-be9c29b29330?q=80&w=800", // blonde bob
  "https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=800", // long waves
  "https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?q=80&w=800"  // short dark
];

/**
 * The row this attempt is working on.
 *
 * Only what the attempt needs, and only ever the caller's own rows. The
 * aspectRatio is asked for separately, because a database that has not had
 * the column pushed yet still has to work — the browser sends the shape
 * back with each attempt, so the row can do without it.
 */
const ROW = {
  id: true,
  userId: true,
  inputImage: true,
  prompt: true,
  status: true,
  creditCost: true,
  gender: true,
  styleName: true,
  colorName: true,
  requestId: true,
  providerRequestId: true,
  createTime: true,
};

/** The shape the browser gets back. */
function answer(row, extra = {}) {
  return NextResponse.json({
    id: row.id,
    status: row.status,
    ...(row.status === "completed" ? { imageUrl: creationImageUrl(row.id) } : {}),
    ...extra,
  });
}

export async function POST(req) {
  const startedAt = Date.now();

  try {
    const user = await requireUser();
    if (!user?.id) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || typeof body.id !== "string") {
      return NextResponse.json({ error: "A generation id is required." }, { status: 400 });
    }

    const creation = await prisma.hairStyle.findFirst({
      where: { id: body.id, userId: user.id },
      select: { ...ROW, aspectRatio: true },
    }).catch(async (err) => {
      // A database without the column still works: the browser sends the
      // shape back with each attempt, so nothing is lost.
      if (!isMissingSchemaError(err)) throw err;
      return prisma.hairStyle.findFirst({
        where: { id: body.id, userId: user.id },
        select: ROW,
      });
    });

    if (!creation) {
      return NextResponse.json({ error: "That generation was not found." }, { status: 404 });
    }

    // Already settled — nothing to do, and the answer is the answer.
    if (creation.status === "completed" || creation.status === "failed") {
      return answer(creation);
    }

    // ---------------------------------------------------------------------
    // Giving up.
    //
    // The browser comes back here when the provider was too slow to answer
    // as many times as the browser was willing to ask. The row is retired
    // and the credits go back, which is what the row would have done on its
    // own if the request had died.
    // ---------------------------------------------------------------------
    if (body.abandon === true) {
      const { count } = await prisma.hairStyle.updateMany({
        where: { id: creation.id, status: "processing" },
        data: { status: "failed", creditCost: 0 },
      });

      if (count === 1) {
        await refundGeneration(user.id, creation.id);
      }

      return NextResponse.json({
        id: creation.id,
        status: "failed",
        error:
          "The image provider did not answer in time. Your credits have been returned.",
      });
    }

    // ---------------------------------------------------------------------
    // Claim the row.
    //
    // The browser asks again until the row is settled, and two tabs — or two
    // polls that overlap — would otherwise both start a generation and both
    // be paid for. The claim is conditional on the row still being
    // "processing", so exactly one of them gets it.
    // ---------------------------------------------------------------------
    const { count: claimed } = await prisma.hairStyle.updateMany({
      where: { id: creation.id, status: "processing" },
      data: { status: "running" },
    });

    if (claimed !== 1) {
      // Somebody else has it. Tell the browser to come back.
      return answer({ ...creation, status: "running" }, { status: "running" });
    }

    // The provider's own limits.
    const providerCapabilities = capabilities();

    // The shape of the picture. The row carries the ratio the create request
    // resolved — that is the picture it promised to make — and the browser
    // sends the same ratio back with each attempt. A row from before the
    // column existed has no ratio of its own, so the browser's is the one.
    const ratios = providerCapabilities.aspectRatios;
    const stored = typeof creation.aspectRatio === "string" ? creation.aspectRatio.trim() : "";
    const sent = typeof body.aspectRatio === "string" ? body.aspectRatio.trim() : "";
    const requested = stored || sent;
    const aspectRatio = ratios.includes(requested) ? requested : "1:1";

    // The prompt is on the row already: it was rendered and stored when the
    // generation was created, so the attempt sends exactly what the row
    // says it sent.
    const prompt = creation.prompt || "";

    // The version without the identity claim, for the provider's own remedy
    // when it refuses a prompt that claims an identity.
    const softenedPrompt = softenIdentityClaim(prompt);

    if (!isGenerationConfigured()) {
      // No provider credential on the server: there is nothing to call. The
      // stock picture stands in, and nothing was charged for it — the create
      // request saw the same thing and charged nothing.
      console.warn(
        "[GENERATION_RUN] the image provider is not configured — " +
          "serving the stock-image fallback. No credits were charged."
      );

      await new Promise((resolve) => setTimeout(resolve, 3000));

      const fallback =
        FALLBACK_HAIRSTYLES[Math.floor(Math.random() * FALLBACK_HAIRSTYLES.length)];

      const finished = await prisma.hairStyle.update({
        where: { id: creation.id },
        data: { resultImage: fallback, status: "completed", creditCost: 0 },
        select: ROW,
      });

      return answer(finished);
    }

    // The provider is given everything the platform has left, less the
    // reserve for settling the row.
    const deadline = startedAt + GENERATION_BUDGET_MS;
    const providerTimeout = providerCapabilities.requestTimeoutMs || 55_000;

    let resultImage = "";
    let providerRequestId = "";
    let status = "running";
    let failureMessage = "";
    let lastError = null;
    let promptUsed = prompt;

    for (let attempt = 1; attempt <= MAX_GENERATION_ATTEMPTS; attempt += 1) {
      const remaining = deadline - Date.now();
      if (!canAffordAnotherAttempt(Date.now(), deadline)) break;

      try {
        const generated = await generateHairstyleImage({
          prompt: promptUsed,
          inputImage: creation.inputImage,
          aspectRatio,
          timeoutMs: Math.min(providerTimeout, remaining),
        });

        if (!isSafeImageUrl(generated.image)) {
          throw new Error("The provider returned an unusable image reference.");
        }

        resultImage = generated.image;
        providerRequestId = generated.requestId;
        status = "completed";
        lastError = null;
        break;
      } catch (err) {
        lastError = err;

        console.warn(
          `[GENERATION_RUN] attempt ${attempt} failed (ratio ${aspectRatio}, prompt ${promptUsed.length} chars, code ${err?.code || "unknown"}${err?.providerCode ? `/${err.providerCode}` : ""}):`,
          promptUsed,
          err?.message || err
        );

        const next = nextAttempt(err, attempt, promptUsed, softenedPrompt);
        if (!next) break;
        if (!canAffordAnotherAttempt(Date.now(), deadline, next.waitMs)) break;

        console.warn(`[GENERATION_RUN] attempt ${attempt + 1}: ${next.reason}`);
        if (next.waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, next.waitMs));
        }
        promptUsed = next.prompt;
      }
    }

    // ---------------------------------------------------------------------
    // Settle the row.
    // ---------------------------------------------------------------------
    if (status === "completed") {
      const finished = await prisma.hairStyle.update({
        where: { id: creation.id },
        data: {
          resultImage,
          providerRequestId: providerRequestId || null,
          status: "completed",
        },
        select: ROW,
      });
      return answer(finished);
    }

    // The provider did not answer in time. That is not a failure of the
    // picture — it is a failure of the clock — so the row goes back to
    // "processing" and the browser asks again. The credits stay where they
    // are until the row is finally given up on.
    const timedOut = lastError?.code === "timeout" || lastError?.code === "unreachable";

    if (timedOut) {
      await prisma.hairStyle.updateMany({
        where: { id: creation.id, status: "running" },
        data: { status: "processing" },
      });

      console.warn(
        `[GENERATION_RUN] the provider did not answer within ${Math.round(
          (deadline - startedAt) / 1000
        )}s — the browser will ask again`
      );

      return NextResponse.json({
        id: creation.id,
        status: "processing",
        retryable: true,
        error: "The image provider did not answer in time. Trying again…",
      });
    }

    // A real refusal. The row is retired and the credits go back.
    failureMessage =
      lastError?.message || "The image provider could not complete this request.";

    await prisma.hairStyle.updateMany({
      where: { id: creation.id, status: "running" },
      data: { status: "failed", creditCost: 0 },
    });
    await refundGeneration(user.id, creation.id);

    return NextResponse.json({
      id: creation.id,
      status: "failed",
      error: failureMessage,
    });
  } catch (error) {
    if (error instanceof GenerationError) {
      console.error("[GENERATION_RUN]", error);
      return NextResponse.json(
        { error: error.message },
        { status: error.status || 500 }
      );
    }
    console.error("[GENERATION_RUN]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
