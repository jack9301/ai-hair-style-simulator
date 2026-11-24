/**
 * The checks for the shape of the generated picture.
 *
 * Run it:
 *
 *     node scripts/test-aspect-ratio.mjs
 *
 * The module under test is pure data-in, string-out — no database, no
 * provider — so the only loader it needs is the one that resolves the
 * extensionless specifiers Next allows and plain Node does not.
 */
import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const {
  parseAspectRatio,
  isSupportedAspectRatio,
  pickAspectRatio,
  pickAspectRatioForFraming,
  resolveAspectRatio,
} = await import("../src/lib/aspect-ratio.js");

const RATIOS = ["1:1", "16:9", "4:3", "3:2", "2:3", "3:4", "9:16", "21:9"];

let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log("  FAIL " + name);
  }
}

/* ── parseAspectRatio ────────────────────────────────────────────────── */

check("a ratio parses to its number", parseAspectRatio("16:9") === 16 / 9);
check("spaces around the colon are allowed", parseAspectRatio(" 16 : 9 ") === 16 / 9);
check("a decimal is allowed", parseAspectRatio("1.5:1") === 1.5);
check("nonsense is refused", parseAspectRatio("wide") === null);
check("a missing half is refused", parseAspectRatio("16:") === null);
check("a zero is refused", parseAspectRatio("0:1") === null);
check("a negative is refused", parseAspectRatio("-16:9") === null);
check("a non-string is refused", parseAspectRatio(null) === null);

/* ── isSupportedAspectRatio ──────────────────────────────────────────── */

check("a supported ratio is supported", isSupportedAspectRatio("2:3", RATIOS));
check("an unsupported ratio is not", !isSupportedAspectRatio("5:4", RATIOS));
check("an empty choice is not a ratio", !isSupportedAspectRatio("", RATIOS));
check("no choice at all is not a ratio", !isSupportedAspectRatio(null, RATIOS));
check("a provider with no ratios supports nothing",
  !isSupportedAspectRatio("1:1", []));
check("surrounding spaces do not matter", isSupportedAspectRatio(" 2:3 ", RATIOS));

/* ── pickAspectRatio ─────────────────────────────────────────────────── */

check("a 4:5 photo lands on 3:4", pickAspectRatio(1200, 1500, RATIOS) === "3:4");
check("a 3:4 photo stays on 3:4", pickAspectRatio(1200, 1600, RATIOS) === "3:4");
check("a landscape photo lands on 4:3", pickAspectRatio(1600, 1200, RATIOS) === "4:3");
check("a square photo stays square", pickAspectRatio(1000, 1000, RATIOS) === "1:1");
check("a phone screenshot lands on 9:16", pickAspectRatio(1080, 1920, RATIOS) === "9:16");
check("an unknown size falls back to a square", pickAspectRatio(null, null, RATIOS) === "1:1");
check("a provider with no ratios gives nothing", pickAspectRatio(100, 100, []) === null);

/* ── pickAspectRatioForFraming ───────────────────────────────────────── */

check("a full-body pose widens the frame to 2:3",
  pickAspectRatioForFraming(1200, 1500, RATIOS, "full-body") === "2:3");
check("a half-body pose widens the frame to 3:4",
  pickAspectRatioForFraming(1200, 1500, RATIOS, "half-body") === "3:4");
check("a photo that is already tall enough keeps its own ratio",
  pickAspectRatioForFraming(1200, 2000, RATIOS, "full-body") === "9:16");
check("no framing is the same as no framing at all",
  pickAspectRatioForFraming(1200, 1500, RATIOS, null) === pickAspectRatio(1200, 1500, RATIOS));

/* ── resolveAspectRatio: the user's own choice comes first ───────────── */

check("the ratio the user picked is the ratio used",
  resolveAspectRatio("16:9", 1200, 1500, RATIOS, "full-body") === "16:9");
check("the user's choice beats the photo's shape",
  resolveAspectRatio("1:1", 1200, 1500, RATIOS, null) === "1:1");
check("the user's choice beats the frame a pose asks for",
  resolveAspectRatio("1:1", 1200, 1500, RATIOS, "full-body") === "1:1");
check("no choice means the photo's own shape",
  resolveAspectRatio(null, 1200, 1500, RATIOS, null) === "3:4");
check("no choice means the frame a pose asks for",
  resolveAspectRatio("", 1200, 1500, RATIOS, "full-body") === "2:3");
check("a ratio the provider does not have is refused",
  resolveAspectRatio("5:4", 1200, 1500, RATIOS, null) === "3:4");
check("a ratio the provider does not have falls back to the frame",
  resolveAspectRatio("5:4", 1200, 1500, RATIOS, "full-body") === "2:3");
check("surrounding spaces in the user's choice do not matter",
  resolveAspectRatio(" 2:3 ", 1200, 1500, RATIOS, null) === "2:3");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
