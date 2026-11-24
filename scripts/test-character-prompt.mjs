/**
 * The checks for the character selection and the prompt built from it.
 *
 * Run it:
 *
 *     node scripts/test-character-prompt.mjs
 *
 * The module under test is pure data-in, string-out — no database, no
 * next-auth — so the only loader it needs is the one that resolves the
 * extensionless specifiers Next allows and plain Node does not.
 */
import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const {
  validateSelection,
  buildCharacterPrompt,
  softenIdentityClaim,
  framingForSelection,
  hairIdsFor,
  PromptTooLongError,
} = await import("../src/lib/character-prompt.js");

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

function promptFor(selection, options = {}) {
  const checked = validateSelection(selection);
  if (!checked.ok) throw new Error(checked.error);
  return buildCharacterPrompt({ selection: checked.selection, ...options });
}

/** The one combined preservation sentence, if there is one. */
function keptText(prompt) {
  return prompt.match(/Keep the original ([^.]+)\./)?.[1] || "";
}

/* ── validateSelection: the shape ────────────────────────────────────── */

check("a non-object is rejected", !validateSelection("curly").ok);
check("an array is rejected", !validateSelection(["curly"]).ok);
check("null is rejected", !validateSelection(null).ok);
check("an empty object is fine", validateSelection({}).ok);
check("an empty object means an empty selection",
  Object.keys(validateSelection({}).selection).length === 0);

/* ── validateSelection: unknown names ────────────────────────────────── */

check("an unknown category is rejected",
  !validateSelection({ wings: { type: "angel" } }).ok);
check("an unknown aspect is rejected",
  !validateSelection({ hair: { length: "long" } }).ok);
check("an unknown option is rejected",
  !validateSelection({ hair: { style: "mohican" } }).ok);
check("an unknown accessory is rejected",
  !validateSelection({ accessories: { item: ["jetpack"] } }).ok);

/* ── validateSelection: the shapes of the values ─────────────────────── */

check("a single-select aspect rejects an array",
  !validateSelection({ hair: { style: ["curly"] } }).ok);
check("a multi-select aspect rejects a string",
  !validateSelection({ accessories: { item: "glasses" } }).ok);
check("an empty accessories list means nothing picked", (() => {
  const r = validateSelection({ accessories: { item: [] } });
  return r.ok && !r.selection.accessories;
})());

/* ── validateSelection: the accessories rules ────────────────────────── */

check("six accessories are allowed",
  validateSelection({ accessories: { item: ["beanie", "glasses", "necklace", "watch", "ring", "scarf"] } }).ok);
check("seven accessories are refused",
  !validateSelection({ accessories: { item: ["beanie", "glasses", "necklace", "watch", "ring", "scarf", "belt"] } }).ok);
check("\"no accessories\" cannot be combined",
  !validateSelection({ accessories: { item: ["none", "glasses"] } }).ok);
check("\"no accessories\" alone is a real pick", (() => {
  const r = validateSelection({ accessories: { item: ["none"] } });
  return r.ok && r.selection.accessories.item.length === 1 && r.selection.accessories.item[0] === "none";
})());
check("duplicate picks are collapsed", (() => {
  const r = validateSelection({ accessories: { item: ["glasses", "glasses"] } });
  return r.ok && r.selection.accessories.item.length === 1;
})());

/* ── validateSelection: normalisation ────────────────────────────────── */

check("the legacy colour spelling resolves to the slug", (() => {
  const r = validateSelection({ hair: { color: "dark brown" } });
  return r.ok && r.selection.hair.color === "dark-brown";
})());
check("a keep-it option is dropped from the selection", (() => {
  const r = validateSelection({ hair: { style: "none", color: "auburn" } });
  return r.ok && !r.selection.hair.style && r.selection.hair.color === "auburn";
})());
check("a selection of keeps is an empty selection", (() => {
  const r = validateSelection({ hair: { style: "none", color: "none" }, pose: { pose: "none" } });
  return r.ok && Object.keys(r.selection).length === 0;
})());

/* ── the prompt is direct edit language, not repeated templates ──────── */

const hairOnly = promptFor({ hair: { style: "curly", color: "auburn" } }).prompt;

check("the opening asks for an edit to the supplied photo",
  hairOnly.startsWith("Edit the supplied reference photo of the same person."));
check("hair and its colour become one instruction",
  hairOnly.includes("Change their hair to thick, bouncy curly auburn red hair."));
check("the old Give them template is gone", !hairOnly.includes("Give them"));
check("the old Do not redesign sentence is gone", !hairOnly.includes("Do not redesign"));
check("the keep-list is one sentence",
  hairOnly.includes("Keep the original head position, camera angle, pose, facial expression, framing and background."));
check("identity protection does not freeze the expression",
  hairOnly.includes("Preserve their identity, facial structure and skin tone.") &&
  !hairOnly.includes("Keep their face"));
check("unrequested details are protected",
  hairOnly.includes("Leave every unrequested detail unchanged."));
check("the opening comes before the changes",
  hairOnly.indexOf("Edit the supplied") < hairOnly.indexOf("Change their hair"));
check("the changes come before the keep-list",
  hairOnly.indexOf("Change their hair") < hairOnly.indexOf("Keep the original"));

check("a hair colour alone changes only the colour",
  promptFor({ hair: { color: "black" } }).prompt.includes("Change their hair colour to black."));
check("a shaved head does not also ask for coloured hair",
  promptFor({ hair: { style: "bald", color: "black" } }).prompt.includes("Change their hair to a shaved head.") &&
  !promptFor({ hair: { style: "bald", color: "black" } }).prompt.includes("black hair"));
check("clothes and their colour become one instruction",
  promptFor({ outfit: { garment: "leather-jacket", color: "black" } }).prompt.includes("Dress them in a leather jacket in black."));
check("shoes and their colour become one instruction",
  promptFor({ shoes: { type: "boots", color: "brown" } }).prompt.includes("Put them in leather boots in brown."));
check("accessories are grouped into one instruction",
  promptFor({ accessories: { item: ["glasses", "necklace"], color: "gold" } }).prompt.includes("Add a pair of glasses and a delicate necklace in gold."));
check("no accessories means removing them",
  promptFor({ accessories: { item: ["none"] } }).prompt.includes("Remove all accessories."));

/* ── releases: a change never contradicts a keep ─────────────────────── */

const withPose = promptFor({ pose: { pose: "kneeling" } });

check("a pose change is explicit", withPose.prompt.includes("Show them kneeling on one knee."));
check("a pose change releases the pose", !keptText(withPose.prompt).includes("pose"));
check("a pose change releases the camera angle", !keptText(withPose.prompt).includes("camera angle"));
check("a pose change releases the framing", !keptText(withPose.prompt).includes("framing"));
check("a pose change releases the head position", !keptText(withPose.prompt).includes("head position"));
check("a pose change keeps the expression", keptText(withPose.prompt).includes("facial expression"));
check("a pose change keeps the background", keptText(withPose.prompt).includes("background"));
check("a kneeling pose asks for the full body", withPose.framing === "full-body");
check("a half-body gesture asks for the half body",
  promptFor({ pose: { pose: "waving" } }).framing === "half-body");
check("no pose means no framing hint",
  promptFor({ hair: { style: "bob" } }).framing === null);

const withCrying = promptFor({ emotion: { emotion: "crying" } }).prompt;

check("crying is an unmistakable instruction",
  withCrying.includes("Make them cry with visible tears in their eyes."));
check("crying does not preserve the old expression",
  !keptText(withCrying).includes("facial expression"));
check("crying does not say to keep the face unchanged",
  !withCrying.includes("Keep their face") && !withCrying.includes("facial features"));
check("an expression change keeps the pose", keptText(withCrying).includes("pose"));
check("smiling remains natural language",
  promptFor({ emotion: { emotion: "smiling" } }).prompt.includes("Show them with a warm, closed-mouth smile."));

const withBackground = promptFor({
  background: { scene: "beach", lighting: "golden-hour" },
}).prompt;

check("a background change releases the background",
  !keptText(withBackground).includes("background"));
check("a background change keeps the pose", keptText(withBackground).includes("pose"));
check("the replacement scene and its light are explicit",
  withBackground.includes("Place them on a beach, lit in warm golden-hour sunlight."));
check("a scene without a lighting change is still a replacement",
  promptFor({ background: { scene: "library" } }).prompt.includes("Place them in a library."));
check("a lighting-only change is explicit",
  promptFor({ background: { lighting: "neon" } }).prompt.includes("Light the scene in colourful neon light."));

/* ── the exact reported case: crying and a different background ──────── */

const reportedSelection = {
  hair: { style: "short", color: "black" },
  outfit: { garment: "t-shirt" },
  accessories: { item: ["sunglasses"] },
  pose: { pose: "hands-on-hips" },
  emotion: { emotion: "crying" },
  background: { scene: "library" },
};
const reported = promptFor(reportedSelection, { genderWord: "male" }).prompt;

check("the reported case combines hair and colour",
  reported.includes("Change their hair to short, neat black hair."));
check("the reported case includes the clothes", reported.includes("Dress them in a plain t-shirt."));
check("the reported case includes the accessory", reported.includes("Add sunglasses."));
check("the reported case includes the pose",
  reported.includes("Show them standing with their hands on their hips."));
check("the reported case includes crying",
  reported.includes("Make them cry with visible tears in their eyes."));
check("the reported case replaces the background",
  reported.includes("Place them in a library."));
check("the reported case never preserves the old background",
  !reported.includes("Keep the original background"));
check("the reported case never preserves the old expression",
  !keptText(reported).includes("facial expression"));
check("the reported case has no repeated Give them commands",
  !reported.includes("Give them"));

/* ── everything at once ──────────────────────────────────────────────── */

const everythingSelection = {
  hair: { style: "curly", color: "auburn" },
  outfit: { garment: "leather-jacket", color: "black" },
  shoes: { type: "boots", color: "brown" },
  accessories: { item: ["glasses", "necklace"], color: "gold" },
  pose: { pose: "kneeling" },
  emotion: { emotion: "smiling" },
  background: { scene: "beach", lighting: "golden-hour" },
  build: { build: "athletic" },
};
const everything = promptFor(everythingSelection, { genderWord: "female" });

check("everything at once fits the provider's cap", everything.prompt.length <= 1500);
check("everything at once leaves no old attributes to keep",
  !everything.prompt.includes("Keep the original"));
check("everything at once still protects facial identity",
  everything.prompt.includes("Preserve their facial structure and skin tone."));
check("everything at once does not repeat Give them",
  !everything.prompt.includes("Give them"));
check("the build instruction does not repeat the word build",
  everything.prompt.includes("Change their physique to an athletic build."));

/* ── the identity claim and its softened form ────────────────────────── */

const strongSelection = {
  hair: { style: "curly", color: "auburn" },
  pose: { pose: "kneeling" },
};
const strong = promptFor(strongSelection, { genderWord: "female" }).prompt;
const soft = promptFor(strongSelection, {
  genderWord: "female",
  identityClaim: false,
}).prompt;

check("the strong opening names the same person",
  strong.startsWith("Edit the supplied reference photo of the same female person."));
check("the softened opening drops the same-person claim",
  soft.startsWith("Edit the supplied reference photo of the female person."));
check("the softened prompt keeps the changes",
  soft.includes("Change their hair to thick, bouncy curly auburn red hair.") &&
  soft.includes("Show them kneeling on one knee."));
check("the softened prompt keeps facial structure without an identity claim",
  soft.includes("Preserve their facial structure and skin tone.") &&
  !soft.includes("Preserve their identity"));
check("the stored-prompt softener produces exactly the soft form",
  softenIdentityClaim(strong) === soft);
check("the two versions have the same frame",
  promptFor(strongSelection).framing === promptFor(strongSelection, { identityClaim: false }).framing);

const withBuild = promptFor({ build: { build: "athletic" } }).prompt;

check("a build change releases the same-person opening",
  withBuild.startsWith("Edit the supplied reference photo of the person."));
check("a build change still protects facial structure",
  withBuild.includes("Preserve their facial structure and skin tone."));
check("a build change releases the framing", !keptText(withBuild).includes("framing"));
check("a pose change keeps the same-person opening",
  withPose.prompt.startsWith("Edit the supplied reference photo of the same person."));
check("a hair change keeps the same-person opening",
  hairOnly.startsWith("Edit the supplied reference photo of the same person."));
check("a build selection has nothing left to soften",
  promptFor({ build: { build: "athletic" } }).prompt ===
  promptFor({ build: { build: "athletic" } }, { identityClaim: false }).prompt);

/* ── framingForSelection ─────────────────────────────────────────────── */

check("a full-body pose asks for the full body",
  framingForSelection(validateSelection({ pose: { pose: "kneeling" } }).selection) === "full-body");
check("a half-body gesture asks for the half body",
  framingForSelection(validateSelection({ pose: { pose: "waving" } }).selection) === "half-body");
check("a hair change asks for no frame at all",
  framingForSelection(validateSelection({ hair: { style: "bob" } }).selection) === null);
check("an empty selection asks for no frame", framingForSelection(null) === null);
check("the helper and the builder agree on the frame", (() => {
  const selection = validateSelection({ pose: { pose: "kneeling" } }).selection;
  return buildCharacterPrompt({ selection }).framing === framingForSelection(selection);
})());

/* ── the free text and the cap ───────────────────────────────────────── */

const withFreeText = promptFor(
  { hair: { style: "bob" } },
  { customPrompt: "soft evening light" }
).prompt;

check("the free text is labelled as additional detail",
  withFreeText.includes("Additional detail: soft evening light."));
check("the free text sits after the changes and before the keep-list",
  withFreeText.indexOf("Change their hair") < withFreeText.indexOf("Additional detail") &&
  withFreeText.indexOf("Additional detail") < withFreeText.indexOf("Keep the original"));

check("an over-long prompt is refused, not truncated", (() => {
  try {
    promptFor({ hair: { style: "curly" } }, { maxPromptLength: 100 });
    return false;
  } catch (err) {
    return err instanceof PromptTooLongError && err.status === 400;
  }
})());

check("the gender word is woven into the opening",
  promptFor({ hair: { style: "bob" } }, { genderWord: "female" }).prompt.startsWith(
    "Edit the supplied reference photo of the same female person."
  ));

/* ── hairIdsFor: the row's style and colour columns ──────────────────── */

check("a hair selection gives the row its ids", (() => {
  const ids = hairIdsFor(validateSelection({ hair: { style: "curly", color: "auburn" } }).selection);
  return ids.styleName === "curly" && ids.colorName === "auburn";
})());
check("the legacy colour keeps its old spelling for the row", (() => {
  const ids = hairIdsFor(validateSelection({ hair: { color: "dark brown" } }).selection);
  return ids.colorName === "dark brown";
})());
check("no hair selection means no ids", (() => {
  const ids = hairIdsFor(validateSelection({ pose: { pose: "sitting" } }).selection);
  return ids.styleName === null && ids.colorName === null;
})());
check("a kept hair means no ids", (() => {
  const ids = hairIdsFor(validateSelection({ hair: { style: "none", color: "none" } }).selection);
  return ids.styleName === null && ids.colorName === null;
})());

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
