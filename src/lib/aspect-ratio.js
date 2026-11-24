// The shape of the generated image.
//
// An image provider takes a fixed set of aspect ratios rather than arbitrary
// width and height. When the reference photo and the requested ratio disagree,
// the provider has to re-frame the picture — and re-framing is exactly what
// throws the face away: a tall photo asked for as a square gets cropped into
// a tight close-up, and a photo whose subject is not in the middle can lose
// the head altogether. Asking for the ratio the photo already has keeps the
// whole frame, and with it the face, where the reference put it.
//
// Which ratios exist is a property of the provider, not of the app, so the
// list is passed in. `src/lib/ai/capabilities.js` holds the list for the
// active provider.
//
// This module is safe to import from both the browser and the server.

/**
 * Turn "16:9" into the number 16 / 9.
 *
 * Returns null for anything that is not a pair of positive numbers, so a
 * malformed entry in a provider's capability list is ignored rather than
 * quietly becoming NaN.
 */
export function parseAspectRatio(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return width / height;
}

/** True when a value is one of the given ratios. */
export function isSupportedAspectRatio(value, ratios) {
  if (typeof value !== "string" || !Array.isArray(ratios)) return false;
  const trimmed = value.trim();
  return ratios.some((ratio) => String(ratio).trim() === trimmed);
}

/**
 * The supported ratio that is closest to a picture of the given size.
 *
 * The comparison is done in log space so that a photo sitting between two
 * ratios is not unfairly pulled towards the wider one: 2:3 and 3:4 are
 * treated as equally far from a square as each other, which a plain
 * difference of ratios would not do.
 *
 * Every common photo shape lands exactly on one of the eight ratios MiniMax
 * accepts — 3:4 and 4:3 phone photos, 9:16 and 16:9 screen shots, 1:1 and
 * 2:3 portraits. The odd ones out (4:5, for instance) snap to the nearest
 * ratio, which moves them by a few percent. The provider also accepts exact
 * `width` and `height` instead of a ratio, which would close that gap; that
 * path is not used here because only the ratio path has been run against the
 * live API.
 *
 * @param {number} width   the picture's width in pixels
 * @param {number} height  the picture's height in pixels
 * @param {string[]} ratios  the ratios the provider accepts, e.g. ["1:1", "16:9"]
 */
export function pickAspectRatio(width, height, ratios) {
  const w = Number(width);
  const h = Number(height);
  const candidates = Array.isArray(ratios) ? ratios : [];

  const usable = candidates.filter((ratio) => parseAspectRatio(ratio) !== null);
  if (usable.length === 0) return null;

  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    // Fall back to a square when the size is unknown — every provider has one.
    const square = usable.find((ratio) => String(ratio).trim() === "1:1");
    return square ?? String(usable[0]).trim();
  }

  const target = Math.log(w / h);
  let best = String(usable[0]).trim();
  let bestDistance = Infinity;

  for (const candidate of usable) {
    const value = parseAspectRatio(candidate);
    const distance = Math.abs(target - Math.log(value));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = String(candidate).trim();
    }
  }

  return best;
}

/**
 * The ratio for a generation that may change how much of the person is in
 * frame.
 *
 * A full-body pose cannot fit into the tight portrait the source photo
 * usually is: a 1:1 headshot asked to show somebody kneeling produces a
 * figure a third of the frame's height. When the chosen options ask for a
 * wider frame than the source photo has, the ratio is widened to fit —
 * `2:3` for a full-body pose, `3:4` for a half-body one.
 *
 * The frame is only ever widened, never narrowed: a source that is already
 * tall enough keeps its own closest ratio, because narrowing could crop the
 * person back out. And when no option asks for a frame, this is exactly
 * `pickAspectRatio`.
 *
 * @param {number} width   the picture's width in pixels
 * @param {number} height  the picture's height in pixels
 * @param {string[]} ratios  the ratios the provider accepts
 * @param {string|null} framing  "full-body" | "half-body" | null
 */
export function pickAspectRatioForFraming(width, height, ratios, framing) {
  const target =
    framing === "full-body" ? "2:3" : framing === "half-body" ? "3:4" : null;

  if (target && isSupportedAspectRatio(target, ratios)) {
    const w = Number(width);
    const h = Number(height);
    const targetValue = parseAspectRatio(target);

    const hasSize = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
    if (!hasSize) return target;

    // A small margin so a source that is already the target shape is not
    // moved to it a second time.
    if (w / h > targetValue + 0.05) return target;
  }

  return pickAspectRatio(width, height, ratios);
}

/**
 * The ratio a generation should use, when the user may have chosen one.
 *
 * The user's own choice comes first: if they picked a ratio the provider
 * supports, that is the ratio they get — whatever the photo's shape or the
 * frame the chosen options ask for would otherwise decide. A person who
 * wants a square result gets a square result, even with a full-body pose
 * picked.
 *
 * Only when no choice was made — or the choice was one the provider does
 * not have — does the shape of the source photo and the frame the options
 * ask for decide.
 *
 * @param {string|null} requested  the ratio the user picked, or null
 * @param {number} width   the picture's width in pixels
 * @param {number} height  the picture's height in pixels
 * @param {string[]} ratios  the ratios the provider accepts
 * @param {string|null} framing  "full-body" | "half-body" | null
 */
export function resolveAspectRatio(requested, width, height, ratios, framing) {
  if (isSupportedAspectRatio(requested, ratios)) {
    return String(requested).trim();
  }
  return pickAspectRatioForFraming(width, height, ratios, framing) || "1:1";
}
