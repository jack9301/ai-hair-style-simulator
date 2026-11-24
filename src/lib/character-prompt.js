// Turning a character selection into the prompt the provider reads.
//
// The Studio's pickers produce a *selection* — a nested object of option ids,
// shaped like `{ hair: { style: "curly", color: "auburn" } }`. This module is
// the only place that knows how to read one: it checks that every id exists
// in the catalogue, refuses the combinations the catalogue forbids, and then
// renders the selection into the sentences MiniMax is given.
//
// Why the server renders the prompt rather than trusting the client's words:
// a client could otherwise write any instruction it liked. With the ids
// rendered here, the worst a hand-written request can do is pick a valid
// option.
//
// The keep-list is derived, never fixed. A category the user changed
// *releases* the parts of the reference photo it is allowed to change — the
// pose releases the pose, the expression releases the expression — and the
// clauses that survive are the ones the prompt asks the provider to keep. A
// fixed keep-list would contradict the request the moment a pose or a
// background was chosen. The face is not releasable: it is the identity the
// whole reference is for.
//
// Safe to import from the browser and the server. No environment variables,
// no config: the prompt cap is passed in, because it belongs to the provider.

import {
  CATEGORIES,
  categoryById,
  optionById,
  PRESERVE_CLAUSES,
  IDENTITY_CLAUSE,
  IDENTITY_CLAIM_CLAUSE,
  MAX_ACCESSORIES,
} from "./character-options";

/**
 * The assembled prompt did not fit the provider's cap.
 *
 * This is a 400, not a silent truncation: a truncated prompt loses the
 * keep-list off the end, which is the worst possible place to lose it.
 */
export class PromptTooLongError extends Error {
  constructor(length, maxLength) {
    super(
      `The selected options make too long a prompt for the image provider ` +
        `(${length} characters; the limit is ${maxLength}). Remove an accessory or shorten the additional detail.`
    );
    this.name = "PromptTooLongError";
    this.status = 400;
  }
}

/** MiniMax's documented cap, used when the caller does not name one. */
export const DEFAULT_MAX_PROMPT_LENGTH = 1500;

/**
 * Check a selection against the catalogue, and normalise it.
 *
 * Returns `{ ok: true, selection }` with every id resolved to its canonical
 * spelling — the legacy colour ids (`dark brown`) become their slugs
 * (`dark-brown`) — or `{ ok: false, error }` with a message the user can
 * act on. Nothing is thrown: a bad selection is a 400, not a crash.
 *
 * The normalised form drops the aspects left at "keep as it is" and the
 * categories with nothing chosen, so what comes back is exactly what the
 * prompt will mention.
 */
export function validateSelection(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "The options must be an object." };
  }

  const selection = {};

  for (const [categoryId, aspects] of Object.entries(input)) {
    const category = categoryById(categoryId);
    if (!category) {
      return { ok: false, error: `Unknown category: "${categoryId}".` };
    }
    if (typeof aspects !== "object" || aspects === null || Array.isArray(aspects)) {
      return { ok: false, error: `The ${category.label.toLowerCase()} options must be an object.` };
    }

    const out = {};

    for (const [aspectId, value] of Object.entries(aspects)) {
      const aspect = category.aspects.find((a) => a.id === aspectId);
      if (!aspect) {
        return { ok: false, error: `Unknown ${category.label.toLowerCase()} option: "${aspectId}".` };
      }

      if (aspect.multi) {
        // A set of picks. An empty set is the same as not answering.
        if (!Array.isArray(value)) {
          return { ok: false, error: `Pick one or more ${category.label.toLowerCase()}, or leave it out.` };
        }
        if (value.length === 0) continue;

        const max = category.maxItems || MAX_ACCESSORIES;
        if (value.length > max) {
          return {
            ok: false,
            error: `Pick at most ${max} ${category.label.toLowerCase()} — every one of them adds to the prompt the provider reads.`,
          };
        }

        const ids = [];
        for (const id of value) {
          if (typeof id !== "string") {
            return { ok: false, error: `The ${category.label.toLowerCase()} picks must be option ids.` };
          }
          const option = optionById(categoryId, aspectId, id);
          if (!option) {
            return { ok: false, error: `Unknown ${category.label.toLowerCase()} option: "${id}".` };
          }
          ids.push(option.id);
        }

        const unique = [...new Set(ids)];
        if (category.exclusive && unique.includes(category.exclusive) && unique.length > 1) {
          return {
            ok: false,
            error: `"No accessories" cannot be picked together with anything else.`,
          };
        }
        out[aspectId] = unique;
      } else {
        if (typeof value !== "string" || Array.isArray(value)) {
          return { ok: false, error: `Pick one ${category.label.toLowerCase()} option.` };
        }
        const option = optionById(categoryId, aspectId, value);
        if (!option) {
          return { ok: false, error: `Unknown ${category.label.toLowerCase()} option: "${value}".` };
        }
        // "Keep as it is" is the default: leave it out of the selection.
        if (option.id === "none" && option.prompt === null) continue;
        out[aspectId] = option.id;
      }
    }

    if (Object.keys(out).length > 0) selection[categoryId] = out;
  }

  return { ok: true, selection };
}

/**
 * The widest frame any chosen option asks for — or null when nothing chose
 * one.
 *
 * A full-body pose needs a taller picture than a headshot source; a
 * half-body gesture needs a slightly taller one. The widest request wins:
 * a full-body pose and a half-body gesture in one selection ask for the
 * full-body picture.
 *
 * The Studio asks for this too, to tell the user when the ratio they picked
 * does not suit the pose they picked — so the answer has to come from the
 * catalogue, not from a second, drifting copy of the rule.
 */
export function framingForSelection(selection) {
  let framing = null;

  for (const category of CATEGORIES) {
    const chosen = selection?.[category.id];
    if (!chosen) continue;

    for (const aspect of category.aspects) {
      const value = chosen[aspect.id];
      if (value === undefined || value === null) continue;
      const ids = Array.isArray(value) ? value : [value];

      for (const id of ids) {
        const option = optionById(category.id, aspect.id, id);
        if (!option || option.prompt === null) continue;
        if (option.framing === "full-body") framing = "full-body";
        else if (option.framing === "half-body" && framing !== "full-body") {
          framing = "half-body";
        }
      }
    }
  }

  return framing;
}

/**
 * Render a validated selection into the prompt the provider reads.
 *
 * The selection must already be through `validateSelection`; unknown ids are
 * ignored here rather than re-checked, because the route checks first and
 * the tests exercise the two separately.
 *
 * Returns `{ prompt, framing }`. `framing` is the widest frame any chosen
 * option asks for — a full-body pose needs a taller picture than a headshot
 * source — or null when nothing chose one.
 *
 * Throws `PromptTooLongError` when the assembled prompt does not fit.
 */
/** Join phrases as readable English: "a, b and c". */
function joinWords(items) {
  if (items.length <= 1) return items[0] || "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Read one single-select option, ignoring "keep as it is". */
function chosenOption(categoryId, aspectId, chosen) {
  const id = chosen?.[aspectId];
  if (typeof id !== "string") return null;
  const option = optionById(categoryId, aspectId, id);
  return option && option.prompt !== null ? option : null;
}

/** The colour word without the noun it was written for ("black hair" → "black"). */
function colourWord(option, noun) {
  const suffix = ` ${noun}`;
  return option.prompt.endsWith(suffix)
    ? option.prompt.slice(0, -suffix.length)
    : option.prompt;
}

/**
 * Turn one category into natural edit instructions.
 *
 * The old renderer put every aspect through the same "Give them …" template.
 * That was easy to generate but poor instruction prose: hair and its colour
 * became two sentences, three accessories became three more, and the result
 * read like a list of commands fighting for attention. Each category now
 * composes its own aspects into one instruction, with a verb that says what
 * kind of edit it is.
 */
function renderCategoryChanges(categoryId, chosen) {
  if (categoryId === "hair") {
    const style = chosenOption("hair", "style", chosen);
    const colour = chosenOption("hair", "color", chosen);

    // Colouring a shaved head would ask for hair that is not there.
    if (style?.id === "bald") return [`Change their hair to ${style.prompt}.`];

    if (style && colour) {
      const colourText = colourWord(colour, "hair");
      const description = style.prompt.includes("hair")
        ? style.prompt.replace("hair", `${colourText} hair`)
        : `${style.prompt} in ${colourText}`;
      return [`Change their hair to ${description}.`];
    }
    if (style) return [`Change their hair to ${style.prompt}.`];
    if (colour) return [`Change their hair colour to ${colourWord(colour, "hair")}.`];
    return [];
  }

  if (categoryId === "outfit") {
    const garment = chosenOption("outfit", "garment", chosen);
    const colour = chosenOption("outfit", "color", chosen);
    const colourText = colour ? ` in ${colourWord(colour, "clothes")}` : "";
    if (garment) return [`Dress them in ${garment.prompt}${colourText}.`];
    if (colour) return [`Make their clothes ${colourWord(colour, "clothes")}.`];
    return [];
  }

  if (categoryId === "shoes") {
    const shoes = chosenOption("shoes", "type", chosen);
    const colour = chosenOption("shoes", "color", chosen);
    const colourText = colour ? ` in ${colourWord(colour, "shoes")}` : "";
    if (shoes) return [`Put them in ${shoes.prompt}${colourText}.`];
    if (colour) return [`Make their shoes ${colourWord(colour, "shoes")}.`];
    return [];
  }

  if (categoryId === "accessories") {
    const ids = Array.isArray(chosen?.item) ? chosen.item : [];
    const items = ids
      .map((id) => optionById("accessories", "item", id))
      .filter((option) => option && option.prompt !== null);
    const colour = chosenOption("accessories", "color", chosen);
    const colourText = colour ? ` in ${colourWord(colour, "accessories")}` : "";

    if (items.some((option) => option.id === "none")) {
      return ["Remove all accessories."];
    }
    if (items.length > 0) {
      return [`Add ${joinWords(items.map((option) => option.prompt))}${colourText}.`];
    }
    if (colour) return [`Make their accessories ${colourWord(colour, "accessories")}.`];
    return [];
  }

  if (categoryId === "pose") {
    const pose = chosenOption("pose", "pose", chosen);
    return pose ? [`Show them ${pose.prompt}.`] : [];
  }

  if (categoryId === "emotion") {
    const emotion = chosenOption("emotion", "emotion", chosen);
    if (!emotion) return [];

    // Say what the face should do, rather than "change their expression to a
    // tearful expression". Crying in particular has to be unmistakable: an
    // identity-preservation clause must not be able to read as "keep the
    // original expression".
    if (emotion.id === "crying") {
      return ["Make them cry with visible tears in their eyes."];
    }
    if (emotion.prompt.includes("expression")) {
      const description = emotion.prompt
        .replace(/^(?:a|an) /, "")
        .replace(/\s+expression\b/, "");
      return [`Make them look ${description}.`];
    }
    return [`Show them with ${emotion.prompt}.`];
  }

  if (categoryId === "background") {
    const scene = chosenOption("background", "scene", chosen);
    const lighting = chosenOption("background", "lighting", chosen);
    if (scene && lighting) {
      return [`Place them ${scene.prompt}, lit ${lighting.prompt}.`];
    }
    if (scene) return [`Place them ${scene.prompt}.`];
    if (lighting) return [`Light the scene ${lighting.prompt}.`];
    return [];
  }

  if (categoryId === "build") {
    const build = chosenOption("build", "build", chosen);
    return build ? [`Change their physique to ${build.prompt}.`] : [];
  }

  return [];
}

export function buildCharacterPrompt({
  selection,
  genderWord = "",
  customPrompt = "",
  maxPromptLength = DEFAULT_MAX_PROMPT_LENGTH,
  identityClaim = true,
} = {}) {
  const changes = [];
  const released = new Set();

  for (const category of CATEGORIES) {
    const chosen = selection?.[category.id];
    if (!chosen) continue;

    const categoryChanges = renderCategoryChanges(category.id, chosen);
    if (categoryChanges.length === 0) continue;

    changes.push(...categoryChanges);
    for (const clause of category.releases || []) released.add(clause);
  }

  // The widest frame any chosen option asks for — the same answer the
  // Studio shows the user next to the ratio picker.
  const framing = framingForSelection(selection);

  const keeps = Object.entries(PRESERVE_CLAUSES)
    .filter(([clause]) => !released.has(clause))
    .map(([, phrase]) => phrase);

  // A body change releases the identity claim: asking for a different build
  // and insisting that nothing about the person may change is contradictory.
  // The retry can also request the softer version after a provider refusal.
  const claimsIdentity =
    identityClaim && !released.has(IDENTITY_CLAIM_CLAUSE);
  const subject = genderWord ? `${genderWord} person` : "person";

  const identityLead = claimsIdentity
    ? `Edit the supplied reference photo of the same ${subject}.`
    : `Edit the supplied reference photo of the ${subject}.`;

  const preservation = claimsIdentity
    ? IDENTITY_CLAUSE
    : "Preserve their facial structure and skin tone.";

  const detail = customPrompt
    ? `Additional detail: ${customPrompt.trim()}${/[.!?]$/.test(customPrompt.trim()) ? "" : "."}`
    : "";

  const prompt = [
    identityLead,
    ...changes,
    detail,
    // One preservation sentence, not six repetitions of "Keep the same …".
    keeps.length ? `Keep the original ${joinWords(keeps)}.` : "",
    preservation,
    "Leave every unrequested detail unchanged.",
  ]
    .filter(Boolean)
    .join(" ");

  if (prompt.length > maxPromptLength) {
    throw new PromptTooLongError(prompt.length, maxPromptLength);
  }

  return { prompt, framing };
}

/**
 * The same prompt without the identity claim.
 *
 * The claim is two sentences at the head of the prompt — the one that calls
 * the reference the same identity, and the one that refuses to redesign
 * them. They are removed here by their exact text, because the builder
 * writes them and the builder is the only thing that writes them.
 *
 * This exists for the case where the prompt is already on a row and cannot
 * be built again: the attempt that works on a stored row has the finished
 * prompt, not the selection that produced it, and the provider's own answer
 * to an identity-policy refusal is to take the claim out.
 *
 * A prompt that does not carry the claim comes back unchanged.
 */
export function softenIdentityClaim(prompt) {
  if (typeof prompt !== "string" || !prompt) return prompt;

  let softened = prompt
    // The current opening.
    .replace(
      /Edit the supplied reference photo of the same ((?:[a-z]+ )?)person\./,
      "Edit the supplied reference photo of the $1person."
    )
    // Rows written by the previous prompt shape.
    .replace(
      /Use the ((?:[a-z]+ )?)person in the reference photo as the same identity\. /,
      "Use the $1person in the reference photo as the subject of this picture. "
    )
    .replace("Do not redesign them or create a similar-looking new person. ", "");

  softened = softened.replace(
    "Preserve their identity, facial structure and skin tone.",
    "Preserve their facial structure and skin tone."
  );

  return softened;
}

/**
 * The style and colour ids a selection implies for the creation row.
 *
 * The row's `styleName` and `colorName` columns keep being written because
 * the dashboard's usage breakdown groups by them. They hold ids, the way the
 * existing rows do — and for the three colours that used to have spaces in
 * their ids, the old spelling, so new rows group with the ones already
 * stored rather than starting a second bucket for the same colour.
 *
 * A selection with no hair change returns nulls, and the caller decides the
 * default — the generation route falls back to the values it uses today,
 * and the preferences route stores null for "no default".
 */
export function hairIdsFor(selection) {
  const styleOption = selection?.hair?.style
    ? optionById("hair", "style", selection.hair.style)
    : null;
  const colorOption = selection?.hair?.color
    ? optionById("hair", "color", selection.hair.color)
    : null;

  return {
    styleName: styleOption && styleOption.prompt !== null ? styleOption.id : null,
    colorName:
      colorOption && colorOption.prompt !== null
        ? colorOption.legacyIds?.[0] ?? colorOption.id
        : null,
  };
}
