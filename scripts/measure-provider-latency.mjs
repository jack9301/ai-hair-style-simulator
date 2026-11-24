/**
 * Where does the time go in a generation?
 *
 * The provider's answer time looked all over the place — fifteen seconds one
 * minute and sixty the next — and the app only has sixty seconds in total
 * on the Vercel plan this project is on. Before changing the app's shape, it
 * is worth knowing which part of the request the time is actually spent in:
 *
 *   - the round trip to the provider;
 *   - carrying the reference photo (the body is megabytes of base64);
 *   - the provider working on the prompt and the ratio;
 *   - the reference photo itself making the work heavier.
 *
 * None of this needs anybody's photograph. The upload is measured with a
 * blob of random bytes, which the provider rejects — it reads the body, then
 * answers at once, so the time it takes is the time the body took to get
 * there. The generation is measured with the prompts the app builds.
 *
 *   node --env-file=.env scripts/measure-provider-latency.mjs
 *
 * The generations cost a generation each. The rejected requests cost
 * nothing but a few hundred kilobytes of upload.
 */

import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const { buildCharacterPrompt, validateSelection } = await import(
  "../src/lib/character-prompt.js"
);

const BASE_URL = (process.env.MINIMAX_API_BASE_URL || "https://api.minimax.cn").replace(
  /\/+$/
);
const API_KEY = process.env.MINIMAX_API_KEY;
const MODEL = process.env.MINIMAX_IMAGE_MODEL || "image-01";

if (!API_KEY) {
  console.error("MINIMAX_API_KEY is not set.");
  process.exit(1);
}

/** The prompt the app builds for a hair-and-clothes change. */
const selection = validateSelection({
  hair: { style: "curly", color: "auburn" },
  outfit: { garment: "tank-top" },
}).selection;

const { prompt } = buildCharacterPrompt({ selection, maxPromptLength: 1500 });

/** Random bytes, so the provider rejects it — but only after reading it. */
function blob(bytes) {
  return Buffer.alloc(bytes, 7).toString("base64");
}

/**
 * Send one request and time it.
 *
 * `image` is what goes into `subject_reference`. When it is null the
 * request carries no reference at all.
 */
async function send({ label, ratio, image, note }) {
  const body = {
    model: MODEL,
    prompt,
    aspect_ratio: ratio,
    n: 1,
    response_format: "base64",
    prompt_optimizer: false,
    ...(image ? { subject_reference: [{ type: "character", image_file: image }] } : {}),
  };

  const bytes = Buffer.byteLength(JSON.stringify(body));
  const startedAt = performance.now();

  let status = null;
  let code = null;
  let message = "";
  let imageBytes = 0;

  try {
    const res = await fetch(`${BASE_URL}/v1/image_generation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    status = res.status;
    const payload = await res.json().catch(() => null);
    code = payload?.base_resp?.status_code;
    message = payload?.base_resp?.status_msg || payload?.message || "";
    const base64 = payload?.data?.image_base64;
    const raw = Array.isArray(base64) ? base64[0] : base64;
    imageBytes = raw ? Math.round((raw.length * 3) / 4 / 1024) : 0;
  } catch (err) {
    message = `${err.name}: ${err.message}`;
  }

  const elapsed = `${(performance.now() - startedAt).toFixed(0)}ms`;
  console.log(
    `  ${label.padEnd(44)} ${elapsed.padStart(8)}  body ${Math.round(
      bytes / 1024
    )}KB  http ${status ?? "-"}  code ${code ?? "-"}  ${
      imageBytes ? `image ${imageBytes}KB` : ""
    }`
  );
  if (note) console.log(`      ${message}`);
  if (message) console.log(`      → ${message}`);
}

console.log("\nWhat the request body costs to deliver");
console.log("  (these are rejected on the image, so they cost upload only)");

if (process.argv.includes("--set=size")) {
  // The provider takes the size of the finished picture as width and
  // height, between 512 and 2048 and in multiples of 8, and the picture it
  // makes is that many pixels. If the time it takes follows the pixels,
  // asking for a smaller picture is the one lever that makes it fit inside
  // the request the platform allows.
  //
  // The ratios and the sizes are measured together, and interleaved, so
  // that a provider which is simply busier at one moment cannot be mistaken
  // for a shape that is slower than another. `3:4` and `864x1152` are the
  // same shape and the same number of pixels — one asked for by name, the
  // other by size — so the difference between them is the difference
  // between the two ways of asking.
  console.log("\nAsking for the shape by name, and by size");
  const cases = [
    { label: "1:1 by name", body: { aspect_ratio: "1:1" } },
    { label: "3:4 by name", body: { aspect_ratio: "3:4" } },
    { label: "864x1152 by size (the native 3:4)", body: { width: 864, height: 1152 } },
    { label: "1:1 by name, again", body: { aspect_ratio: "1:1" } },
    { label: "3:4 by name, again", body: { aspect_ratio: "3:4" } },
  ];

  for (const testCase of cases) {
    const body = {
      model: MODEL,
      prompt,
      n: 1,
      response_format: "base64",
      prompt_optimizer: false,
      ...testCase.body,
    };
    const startedAt = performance.now();
    let status = null;
    let code = null;
    let message = "";
    try {
      const res = await fetch(`${BASE_URL}/v1/image_generation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${API_KEY}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      status = res.status;
      const payload = await res.json().catch(() => null);
      code = payload?.base_resp?.status_code;
      message = payload?.base_resp?.status_msg || payload?.message || "";
    } catch (err) {
      message = `${err.name}: ${err.message}`;
    }
    const elapsed = `${(performance.now() - startedAt).toFixed(0)}ms`;
    console.log(
      `  ${testCase.label.padEnd(44)} ${elapsed.padStart(8)}  http ${status ?? "-"}  code ${code ?? "-"}`
    );
    if (message) console.log(`      → ${message}`);
  }
  console.log("");
  process.exit(0);
}

await send({
  label: "no reference at all",
  ratio: "1:1",
  image: null,
});
await send({
  label: "a 100 KB blob as the reference",
  ratio: "1:1",
  image: `data:image/jpeg;base64,${blob(100 * 1024)}`,
});
await send({
  label: "a 700 KB blob as the reference",
  ratio: "1:1",
  image: `data:image/jpeg;base64,${blob(700 * 1024)}`,
});

console.log("\nWhat the provider takes to build the picture");
console.log("  (these are real generations — they cost a generation each)");

for (const ratio of ["1:1", "3:4", "9:16"]) {
  await send({ label: `generated at ${ratio}`, ratio, image: null });
}

console.log("");
