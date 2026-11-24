/**
 * Why does a generation with appearance demands fail?
 *
 * The Studio works for a plain hairstyle swap and fails once the prompt also
 * asks for a body, a pose or a set of clothes. Two things change at that
 * moment, and they are hard to tell apart from the outside:
 *
 *   1. the prompt grows, gains "Give them an athletic build" and loses the
 *      keep-list clauses the new pose released;
 *   2. the aspect ratio changes — a full-body pose asks for a taller frame,
 *      and the code that was written for this sends whatever the provider
 *      supports instead of the constant "1:1" the old code always sent.
 *
 * So this script asks the provider the same question several ways, with one
 * reference photo and one set of prompts, and prints what came back. It is
 * read-only against the database (one row's input image) and it never prints
 * the image itself.
 *
 *   node --env-file=.env scripts/diagnose-generation.mjs
 *
 * Each call costs one generation on the provider's account.
 */

import { register } from "node:module";

// The modules under test import with the extensionless specifiers Next
// allows and plain Node does not, so the loader that adds the extension is
// registered first.
register("./lib/prisma-loader.mjs", import.meta.url);

const { Pool } = await import("pg");
const { stripSslMode } = await import("../src/lib/db-url.js");
const { buildCharacterPrompt, validateSelection } = await import(
  "../src/lib/character-prompt.js"
);

/** Print the prompts and stop — no provider calls, no database. */
const DRY = process.argv.includes("--dry");

/**
 * Ask without a reference photo.
 *
 * The reference is the person's own picture, and copying it out of the
 * database is its own decision. This mode leaves it where it is: the same
 * prompts go to the provider with no `subject_reference` at all, which is
 * enough to tell a prompt the provider refuses outright from one it accepts
 * — and it moves no image data anywhere.
 */
const NO_REFERENCE = process.argv.includes("--no-reference");

/**
 * How long one call may take.
 *
 * The provider's own answer time is all over the place — fifteen seconds one
 * minute and sixty the next — so the default here is longer than the app's
 * own 45-second ceiling on purpose: the point is to see what the provider
 * actually does, not what the app allows.
 */
const CALL_TIMEOUT_MS = 120_000;

/** Which set of cases to run. */
const SET = process.argv.includes("--set=split") ? "split" : "main";

const BASE_URL = (process.env.MINIMAX_API_BASE_URL || "https://api.minimax.cn").replace(
  /\/+$/
);
const API_KEY = process.env.MINIMAX_API_KEY;
const MODEL = process.env.MINIMAX_IMAGE_MODEL || "image-01";

if (!API_KEY) {
  console.error("MINIMAX_API_KEY is not set.");
  process.exit(1);
}

/** One reference photo — the most recent one the app was actually given. */
async function loadReferenceImage() {
  const connectionString = process.env.DATABASE_URL
    ? stripSslMode(process.env.DATABASE_URL)
    : undefined;
  if (!connectionString) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 2,
    connectionTimeoutMillis: 15_000,
  });

  try {
    const { rows } = await pool.query(
      `SELECT "inputImage" FROM "HairStyle"
        WHERE "inputImage" IS NOT NULL AND "inputImage" <> ''
        ORDER BY "createTime" DESC LIMIT 1`
    );
    const inputImage = rows[0]?.inputImage;
    if (!inputImage) {
      console.error("No creation with a stored reference photo was found.");
      process.exit(1);
    }
    return inputImage;
  } finally {
    await pool.end();
  }
}

/** Ask the provider, and report what it said without guessing at it. */
async function ask({ label, prompt, inputImage, aspectRatio }) {
  const startedAt = performance.now();

  let res;
  let payload = null;
  let transportError = null;

  try {
    res = await fetch(`${BASE_URL}/v1/image_generation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        prompt,
        aspect_ratio: aspectRatio,
        n: 1,
        response_format: "base64",
        prompt_optimizer: false,
        ...(inputImage
          ? { subject_reference: [{ type: "character", image_file: inputImage }] }
          : {}),
      }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    payload = await res.json().catch(() => null);
  } catch (err) {
    transportError = err;
  }

  const elapsed = `${(performance.now() - startedAt).toFixed(0)}ms`;

  console.log(`\n── ${label} ──`);
  console.log(`  ratio    ${aspectRatio}`);
  console.log(`  prompt   ${prompt.length} chars`);
  console.log(`  elapsed  ${elapsed}`);

  if (transportError) {
    console.log(`  TRANSPORT ERROR: ${transportError.name}: ${transportError.message}`);
    return { ok: false };
  }

  const statusCode = payload?.base_resp?.status_code;
  const statusMsg = payload?.base_resp?.status_msg;
  console.log(`  http     ${res.status}`);
  console.log(
    `  base_resp ${statusCode ?? "(none)"} ${statusMsg ?? ""}`.trimEnd()
  );

  const base64 = payload?.data?.image_base64;
  const image = Array.isArray(base64) ? base64[0] : base64;
  const urls = payload?.data?.image_urls;
  const failed = Number(payload?.metadata?.failed_count || 0);

  if (image) {
    console.log(`  IMAGE OK  ${Math.round((image.length * 3) / 4 / 1024)} KB`);
    return { ok: true, statusCode };
  }
  if (Array.isArray(urls) && urls[0]) {
    console.log(`  IMAGE OK (url) ${urls[0].slice(0, 60)}…`);
    return { ok: true, statusCode };
  }
  if (failed > 0) {
    console.log(`  NO IMAGE — every one was safety-blocked (failed_count ${failed})`);
    return { ok: false, statusCode };
  }

  console.log(`  NO IMAGE — the provider sent nothing back`);
  return { ok: false, statusCode };
}

const reference = DRY || NO_REFERENCE ? null : await loadReferenceImage();
if (reference) {
  console.log(
    `Reference photo: ${Math.round((reference.length * 3) / 4 / 1024)} KB, ` +
      `${reference.slice(0, 30)}…`
  );
}
if (NO_REFERENCE) {
  console.log("No reference photo — the prompt alone is being tested.");
}

// ---------------------------------------------------------------------------
// The cases.
// ---------------------------------------------------------------------------

/** Build a prompt the way the route builds it, from a selection. */
function promptFor(selection, { identityClaim = true } = {}) {
  const checked = validateSelection(selection);
  if (!checked.ok) throw new Error(checked.error);
  return buildCharacterPrompt({
    selection: checked.selection,
    genderWord: "female",
    customPrompt: "",
    maxPromptLength: 1500,
    identityClaim,
  });
}

const HAIR_ONLY = { hair: { style: "curly", color: "auburn" } };
const HAIR_AND_BUILD = {
  hair: { style: "curly", color: "auburn" },
  build: { build: "athletic" },
};
const HAIR_BUILD_POSE = {
  hair: { style: "curly", color: "auburn" },
  build: { build: "athletic" },
  pose: { pose: "kneeling" },
};
const HAIR_POSE = {
  hair: { style: "curly", color: "auburn" },
  pose: { pose: "kneeling" },
};
const EVERYTHING = {
  hair: { style: "curly", color: "auburn" },
  outfit: { garment: "leather-jacket", color: "black" },
  shoes: { type: "boots", color: "brown" },
  accessories: { item: ["glasses", "necklace"], color: "gold" },
  pose: { pose: "kneeling" },
  emotion: { emotion: "smiling" },
  background: { scene: "beach", lighting: "golden-hour" },
  build: { build: "athletic" },
};

const cases =
  SET === "split"
    ? [
        {
          label: "A. hair + build, identity claim kept",
          selection: HAIR_AND_BUILD,
          aspectRatio: "1:1",
        },
        {
          label: "B. hair + build, identity claim dropped",
          selection: HAIR_AND_BUILD,
          aspectRatio: "1:1",
          identityClaim: false,
        },
        {
          label: "C. hair + pose only, identity claim kept",
          selection: HAIR_POSE,
          aspectRatio: "2:3",
        },
        {
          label: "D. hair + pose only, identity claim dropped",
          selection: HAIR_POSE,
          aspectRatio: "2:3",
          identityClaim: false,
        },
      ]
    : [
        {
          label: "1. hair only, new prompt shape, 1:1",
          selection: HAIR_ONLY,
          aspectRatio: "1:1",
        },
        {
          label: "2. hair only, new prompt shape, 3:4 (the photo's own shape)",
          selection: HAIR_ONLY,
          aspectRatio: "3:4",
        },
        {
          label: "3. hair + build, 1:1",
          selection: HAIR_AND_BUILD,
          aspectRatio: "1:1",
        },
        {
          label: "4. hair + build + pose, 2:3 (full-body framing)",
          selection: HAIR_BUILD_POSE,
          aspectRatio: "2:3",
        },
        {
          label: "5. hair + build + pose, 2:3, identity claim dropped",
          selection: HAIR_BUILD_POSE,
          aspectRatio: "2:3",
          identityClaim: false,
        },
        {
          label: "6. everything at once, 2:3",
          selection: EVERYTHING,
          aspectRatio: "2:3",
        },
      ];

for (const testCase of cases) {
  const built = promptFor(testCase.selection, {
    identityClaim: testCase.identityClaim !== false,
  });

  console.log(`\n${"=".repeat(72)}`);
  console.log(testCase.label);
  console.log(`${"=".repeat(72)}`);
  console.log(built.prompt);
  console.log(`  framing: ${built.framing ?? "(none)"}`);

  if (DRY) continue;

  const result = await ask({
    label: testCase.label,
    prompt: built.prompt,
    inputImage: reference,
    aspectRatio: testCase.aspectRatio,
  });

  console.log(`  → ${result.ok ? "succeeded" : "FAILED"}`);
}

console.log("");
