// Turning a character selection into the prompt the provider reads.
//
// The Studio's pickers produce a *selection* — a nested object of option ids,
// shaped like `{ hair: { style: "curly", color: "auburn" } }`. This module is
// the only place that knows how to read one: it checks that every id exists
// in the catalogue, refuses the combinations the catalogue forbids, and then
// renders the selection into the description of the finished photograph.
//
// Why the server renders the prompt rather than trusting the client's words:
// a client could otherwise write any instruction it liked. With the ids
// rendered here, the worst a hand-written request can do is pick a valid
// option.
//
// The prompt is a caption, not a list of commands. It says who the person is
// (the reference photo is the likeness), what the picture shows, where the
// light and the scene are, and how the photograph was made. Nothing the user
// did not choose is described, which is how the reference photo's own version
// of it survives — and there is therefore nothing in the prompt that can
// contradict the reference.
//
// Safe to import from the browser and the server. No environment variables,
// no config: the prompt cap is passed in, because it belongs to the provider.

import {
  CATEGORIES,
  categoryById,
  optionById,
  MAX_ACCESSORIES,
} from "./character-options";

/**
 * The assembled prompt did not fit the provider's cap.
 *
 * This is a 400, not a silent truncation: a truncated prompt loses the end
 * of the description, which is where the photographic quality sits.
 */
export class PromptTooLongError extends Error {
  constructor(length, maxLength) {
    super(
      `The selected options make too long a prompt for the image provider ` +
        `(${length} characters; the limit is ${maxLength}). Remove an option or shorten the additional detail.`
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

/** The hair, as one phrase: "thick, bouncy curly auburn red hair". */
function hairPhrase(chosen) {
  const style = chosenOption("hair", "style", chosen);
  const colour = chosenOption("hair", "color", chosen);

  // Colouring a shaved head would ask for hair that is not there.
  if (style?.id === "bald") return style.prompt;
  if (style && colour) {
    const colourText = colourWord(colour, "hair");
    return style.prompt.includes("hair")
      ? style.prompt.replace("hair", `${colourText} hair`)
      : `${style.prompt} in ${colourText}`;
  }
  if (style) return style.prompt;
  if (colour) return `${colourWord(colour, "hair")} hair`;
  return "";
}

/** The clothes, as one phrase: "a plain t-shirt in black". */
function outfitPhrase(chosen) {
  const garment = chosenOption("outfit", "garment", chosen);
  const colour = chosenOption("outfit", "color", chosen);
  if (garment) {
    const colourText = colour ? ` in ${colourWord(colour, "clothes")}` : "";
    return `${garment.prompt}${colourText}`;
  }
  if (colour) return `${colourWord(colour, "clothes")} clothes`;
  return "";
}

/** The shoes, as one phrase: "leather boots in brown". */
function shoesPhrase(chosen) {
  const shoes = chosenOption("shoes", "type", chosen);
  const colour = chosenOption("shoes", "color", chosen);
  if (shoes) {
    const colourText = colour ? ` in ${colourWord(colour, "shoes")}` : "";
    return `${shoes.prompt}${colourText}`;
  }
  if (colour) return `${colourWord(colour, "shoes")} shoes`;
  return "";
}

/** The words for how the picture is composed, by the frame it needs. */
const CRAFT = {
  portrait: {
    composition: "Head-and-shoulders composition",
    lens: "85mm lens",
    depth: "shallow depth of field",
  },
  "half-body": {
    composition: "Waist-up composition",
    lens: "50mm lens",
    depth: "shallow depth of field",
  },
  "full-body": {
    composition: "Full-body composition",
    lens: "35mm lens",
    depth: "deep depth of field",
  },
};

/**
 * Turn a validated selection into the instruction the provider reads.
 *
 * The prompt is written as a description of the finished photograph rather
 * than as a list of commands, because that is what the provider reads best:
 * "a woman with long straight black hair, wearing a plain t-shirt" tells it
 * what the picture should contain, where "Give them a plain t-shirt" tells it
 * what to do and leaves everything else to be guessed.
 *
 * The shape follows a photographic caption:
 *
 *   1. who the person is — the reference photo is the likeness;
 *   2. what the picture shows — medium, subject, appearance, pose;
 *   3. where the light and the scene are;
 *   4. how it was made — composition, framing, expression, texture, lens.
 *
 * Anything the user did not choose is simply not described, which is how the
 * reference photo's own version of it survives.
 */
export function buildCharacterPrompt({
  selection,
  genderWord = "",
  customPrompt = "",
  maxPromptLength = DEFAULT_MAX_PROMPT_LENGTH,
  identityClaim = true,
} = {}) {
  const chosen = selection || {};

  // The widest frame any chosen option asks for — the same answer the
  // Studio shows the user next to the ratio picker.
  const framing = framingForSelection(selection);
  const craft = CRAFT[framing] || CRAFT.portrait;

  // 1. The likeness.
  //
  // The reference photo is the person. Saying so first is what makes the
  // face survive, and saying it softly enough for the provider to accept is
  // what the retry's weaker form is for.
  const likeness = identityClaim
    ? "Use the person in the attached reference photo as the likeness."
    : "Use the person in the attached reference photo as the subject.";

  // 2. The subject.
  const subject =
    genderWord === "female"
      ? "a woman"
      : genderWord === "male"
        ? "a man"
        : "a person";

  const medium = framing === "full-body" ? "full-body" : "portrait";

  const appearance = [];
  const hair = hairPhrase(chosen.hair);
  const outfit = outfitPhrase(chosen.outfit);
  const shoes = shoesPhrase(chosen.shoes);
  const pose = chosenOption("pose", "pose", chosen.pose);
  const emotion = chosenOption("emotion", "emotion", chosen.emotion);
  const scene = chosenOption("background", "scene", chosen.background);
  const lighting = chosenOption("background", "lighting", chosen.background);

  if (hair) appearance.push(`with ${hair}`);
  if (outfit) {
    // The shoes join the clothes: "wearing a plain t-shirt with sneakers".
    // Two separate "wearing" phrases in one sentence read badly.
    appearance.push(shoes ? `wearing ${outfit} with ${shoes}` : `wearing ${outfit}`);
  } else if (shoes) {
    appearance.push(`wearing ${shoes}`);
  }
  if (pose) appearance.push(pose.prompt);

  const detail = customPrompt.trim().replace(/[.\s]+$/, "");
  if (detail) appearance.push(detail);

  // 3. The light and the scene.
  //
  // The scene belongs with the light: "warm golden-hour sunlight, with a
  // city street behind". Without a light to lead it, it reads better as one
  // more thing about the picture — "of a man with a library behind".
  const setting = [];
  if (lighting) setting.push(lighting.prompt);
  if (scene) {
    const sceneFragment = `with ${scene.prompt} behind, out of focus`;
    if (lighting) {
      setting.push(sceneFragment);
    } else {
      appearance.push(sceneFragment);
    }
  }

  // The subject and its first attribute read as one phrase — "a woman with
  // long straight black hair" — so there is no comma between them. The rest
  // of the attributes are separated, because they are separate things.
  const subjectSentence = appearance.length
    ? `Photorealistic ${medium} photograph of ${subject} ${appearance[0]}${
        appearance.length > 1 ? `, ${appearance.slice(1).join(", ")}` : ""
      }.`
    : `Photorealistic ${medium} photograph of ${subject}.`;

  const settingSentence = setting.length
    ? `${setting.join(", ")}.`.replace(/^([a-z])/, (letter) => letter.toUpperCase())
    : "";

  // 4. How the picture was made.
  const craftList = [craft.composition, "centered framing"];
  if (emotion) craftList.push(emotion.prompt);
  craftList.push("natural skin texture", craft.lens, craft.depth);
  craftList.push("editorial photography quality");
  const craftSentence = `${craftList.join(", ")}.`;

  const prompt = [
    likeness,
    subjectSentence,
    settingSentence,
    craftSentence,
  ]
    .filter(Boolean)
    .join(" ");

  if (prompt.length > maxPromptLength) {
    throw new PromptTooLongError(prompt.length, maxPromptLength);
  }

  return { prompt, framing };
}

/**
 * The same prompt with the likeness claim softened.
 *
 * The claim is the first sentence — the one that calls the reference photo
 * the person's likeness. MiniMax has an identity policy, and its own answer
 * to a prompt that claims an identity it does not like is to take the claim
 * out and try again. The softened form still points at the reference photo,
 * so the face is still what it is being asked to keep.
 *
 * This exists for the case where the prompt is already on a row and cannot
 * be built again: the attempt that works on a stored row has the finished
 * prompt, not the selection that produced it.
 *
 * A prompt that does not carry the claim comes back unchanged.
 */
export function softenIdentityClaim(prompt) {
  if (typeof prompt !== "string" || !prompt) return prompt;

  return prompt.replace(
    "Use the person in the attached reference photo as the likeness.",
    "Use the person in the attached reference photo as the subject."
  );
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
