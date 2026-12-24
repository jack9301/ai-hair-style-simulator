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

const { CATEGORIES, CATEGORY_IDS } = await import("../src/lib/character-options.js");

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

/* ── the catalogue no longer offers accessories or build ─────────────── */

check("accessories is no longer a category", !CATEGORY_IDS.includes("accessories"));
check("build is no longer a category", !CATEGORY_IDS.includes("build"));
check("the categories are hair, clothes, shoes, pose, expression and background",
  CATEGORY_IDS.join(",") === "hair,outfit,shoes,pose,emotion,background");
check("an accessories selection is refused",
  !validateSelection({ accessories: { item: ["glasses"] } }).ok);
check("a build selection is refused",
  !validateSelection({ build: { build: "athletic" } }).ok);
check("no category has a multi-select aspect",
  CATEGORIES.every((c) => c.aspects.every((a) => !a.multi)));

/* ── validateSelection: the shapes of the values ─────────────────────── */

check("a single-select aspect rejects an array",
  !validateSelection({ hair: { style: ["curly"] } }).ok);
check("an empty selection is fine", validateSelection({}).ok);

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

/* ── the prompt is a photographic caption ────────────────────────────── */

const hairOnly = promptFor({ hair: { style: "curly", color: "auburn" } }).prompt;

check("the prompt opens by naming the reference as the likeness",
  hairOnly.startsWith("Use the person in the attached reference photo as the likeness."));
check("the prompt describes a photograph",
  hairOnly.includes("Photorealistic portrait photograph of a person"));
check("the subject and the first attribute read as one phrase",
  hairOnly.includes("of a person with thick, bouncy curly auburn red hair"));
check("the old Give them template is gone", !hairOnly.includes("Give them"));
check("the old Do not redesign sentence is gone", !hairOnly.includes("Do not redesign"));
check("there is no keep-list any more", !hairOnly.includes("Keep the same"));
check("the composition is stated", hairOnly.includes("Head-and-shoulders composition"));
check("the framing is stated", hairOnly.includes("centered framing"));
check("the texture is stated", hairOnly.includes("natural skin texture"));
check("the lens is stated", hairOnly.includes("85mm lens"));
check("the depth of field is stated", hairOnly.includes("shallow depth of field"));
check("the finish is stated", hairOnly.includes("editorial photography quality"));
check("the likeness comes before the description",
  hairOnly.indexOf("as the likeness") < hairOnly.indexOf("Photorealistic"));
check("the description comes before the craft",
  hairOnly.indexOf("Photorealistic") < hairOnly.indexOf("composition"));

check("a hair colour alone changes only the colour",
  promptFor({ hair: { color: "black" } }).prompt.includes("of a person with black hair."));
check("a shaved head does not also ask for coloured hair",
  promptFor({ hair: { style: "bald", color: "black" } }).prompt.includes("with a shaved head.") &&
  !promptFor({ hair: { style: "bald", color: "black" } }).prompt.includes("black hair"));
check("clothes and their colour read as one phrase",
  promptFor({ outfit: { garment: "leather-jacket", color: "black" } }).prompt.includes("wearing a leather jacket in black"));
check("the shoes join the clothes",
  promptFor({ outfit: { garment: "t-shirt" }, shoes: { type: "sneakers" } }).prompt.includes("wearing a plain t-shirt with sneakers"));
check("shoes alone still read as clothing",
  promptFor({ shoes: { type: "boots", color: "brown" } }).prompt.includes("wearing leather boots in brown"));
check("a woman's description says a woman",
  promptFor({ hair: { style: "bob" } }, { genderWord: "female" }).prompt.includes("of a woman with"));
check("a man's description says a man",
  promptFor({ hair: { style: "bob" } }, { genderWord: "male" }).prompt.includes("of a man with"));
check("an unknown gender describes a person",
  promptFor({ hair: { style: "bob" } }).prompt.includes("of a person with"));

/* ── pose, expression, scene and light ───────────────────────────────── */

const withPose = promptFor({ pose: { pose: "kneeling" } }).prompt;

check("a pose is described in the picture", withPose.includes("kneeling on one knee"));
check("a full-body pose asks for a full-body photograph",
  withPose.includes("Photorealistic full-body photograph of a person"));
check("a full-body pose asks for a full-body composition",
  withPose.includes("Full-body composition"));
check("a full-body pose asks for a wide lens", withPose.includes("35mm lens"));
check("a full-body pose asks for a deep field", withPose.includes("deep depth of field"));

const halfBody = promptFor({ pose: { pose: "waving" } }).prompt;
check("a half-body gesture asks for a waist-up composition",
  halfBody.includes("Waist-up composition"));
check("a half-body gesture asks for a 50mm lens", halfBody.includes("50mm lens"));

const withEmotion = promptFor({ emotion: { emotion: "crying" } }).prompt;
check("crying is unmistakable",
  withEmotion.includes("tearful expression with tears in their eyes"));
check("crying sits with the other craft details",
  withEmotion.includes("centered framing, tearful expression with tears in their eyes, natural skin texture"));

const withBackground = promptFor({
  background: { scene: "beach", lighting: "golden-hour" },
}).prompt;
check("the light and the scene are one sentence",
  withBackground.includes("Warm golden-hour sunlight, with a beach behind, out of focus."));
check("a scene without a light joins the picture",
  promptFor({ background: { scene: "library" } }).prompt.includes("of a person with a library behind, out of focus."));
check("a light without a scene stands alone",
  promptFor({ background: { lighting: "neon" } }).prompt.includes("Colourful neon light."));

/* ── everything at once ──────────────────────────────────────────────── */

const everything = promptFor({
  hair: { style: "curly", color: "auburn" },
  outfit: { garment: "leather-jacket", color: "black" },
  shoes: { type: "boots", color: "brown" },
  pose: { pose: "kneeling" },
  emotion: { emotion: "smiling" },
  background: { scene: "beach", lighting: "golden-hour" },
}, { genderWord: "female" });

check("everything at once fits the provider's cap", everything.prompt.length <= 1500);
check("everything at once has no repeated Give them",
  !everything.prompt.includes("Give them"));
check("everything at once still has one likeness anchor",
  everything.prompt.split("as the likeness").length === 2);
check("everything at once ends with the finish",
  everything.prompt.endsWith("editorial photography quality."));
check("everything at once is a caption, not a list of commands",
  everything.prompt.split(". ").length <= 4);

/* ── the likeness claim and its softened form ────────────────────────── */

const strong = promptFor({ hair: { style: "bob" } }).prompt;
const soft = promptFor({ hair: { style: "bob" } }, { identityClaim: false }).prompt;

check("the strong opening claims the likeness",
  strong.startsWith("Use the person in the attached reference photo as the likeness."));
check("the softened opening only names the subject",
  soft.startsWith("Use the person in the attached reference photo as the subject."));
check("the softened prompt keeps the description",
  soft.includes("Photorealistic portrait photograph of a person with"));
check("the stored-prompt softener produces exactly the soft form",
  softenIdentityClaim(strong) === soft);
check("a prompt with no claim comes back unchanged",
  softenIdentityClaim(soft) === soft);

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
  { customPrompt: "wet styled look" }
).prompt;

check("the free text joins the description",
  withFreeText.includes("with a sleek chin-length bob, wet styled look"));
check("the free text does not introduce a label of its own",
  !withFreeText.includes("Additional detail"));

check("an over-long prompt is refused, not truncated", (() => {
  try {
    promptFor({ hair: { style: "curly" } }, { maxPromptLength: 100 });
    return false;
  } catch (err) {
    return err instanceof PromptTooLongError && err.status === 400;
  }
})());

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
