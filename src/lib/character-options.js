// The character options the Studio offers.
//
// This is the catalogue for the whole character, not just the hair: hair,
// clothes, shoes, what they are wearing, how they are standing, what they
// look like they are feeling, and where they are.
//
// It lives in its own module, like `hairstyle-options.js` did before it,
// because several places need it and they must never disagree: the Studio's
// pickers, the dashboard's Preferences tab, the route that validates a saved
// preference, and the server that turns a selection into a prompt. One list,
// one truth.
//
// Safe to import from the browser and from the server.
//
// ── How the shape works ───────────────────────────────────────────────────
//
// A **category** is one thing the user can change: hair, outfit, shoes, and
// so on. Each category has one or more **aspects** — the axes it can be
// changed along. Hair has two: the style and the colour. Outfit has two: the
// garment and the colour. Pose has one.
//
// An **option** is a single choice within an aspect, and it carries two
// things that matter:
//
// - `prompt` — the words the image provider reads. This is the option's
//   actual effect; the label is only what the user sees. It is deliberately
//   short, because the provider has a cap on the whole prompt.
// - `releases` — the parts of the reference photo this option is allowed to
//   change. Changing the pose releases the pose from the list of things the
//   prompt says to keep; changing the emotion releases the expression.
//
// `releases` is the important one. The prompt tells the provider to
// reproduce the reference exactly — the same pose, the same expression, the
// same framing, the same background — and then asks for one thing to
// change. With a single category that was simple. With eight, a prompt that
// said "keep the same pose" *and* "change their pose to kneeling" would
// contradict itself, and the provider would pick one of the two. So the
// prompt is built from what the user actually changed: a category that was
// chosen releases its own clauses, and a category that was left alone keeps
// them.
//
// The clauses a category can release are listed in `PRESERVE_CLAUSES` below.
//
// ── How the fragments compose ─────────────────────────────────────────────
//
// Every aspect carries a `verb`: the sentence template its fragments are
// dropped into. That is what lets one generic builder turn a selection into a
// prompt without knowing what a "kneeling" or a "bikini" is.
//
//     aspect.verb = "Give them {phrase}."   option.prompt = "a black bikini"
//     → "Give them a black bikini."
//
// Two rules make this work, and every option obeys them:
//
// - **A fragment is a noun phrase that can follow the verb.** Not a sentence,
//   not an instruction, and never something that needs the verb rewritten
//   around it. "a pair of glasses", not "wearing glasses".
// - **A fragment never names the person.** No face, no build, no age. A
//   physical description in the prompt is exactly what invites the provider
//   to invent a similar-looking stranger instead of the person in the photo.
//
// ── The rules the options follow ─────────────────────────────────────────
//
// - The `id` is what is stored and sent. It is a slug, and it does not
//   change when the label does.
// - The `prompt` never says "instead of" or "rather than". The provider
//   needs to be told what to put there, not what to take away.
// - Every aspect has a `none` option, which means "leave this exactly as it
//   is in the photo". A user who only wants new shoes should be able to say
//   so, and the prompt should then keep everything else.

/* ── The shared colour palette ───────────────────────────────────────────── */

/**
 * How many accessories one generation may carry.
 *
 * The cap is measured, not guessed: each accessory adds a sentence to the
 * prompt, and six leaves the whole prompt inside the provider's length cap
 * with the full free-text budget. The check is repeated on the server, so a
 * hand-written request cannot pick more.
 */
export const MAX_ACCESSORIES = 6;

/**
 * The colours that can be chosen for hair, clothes, shoes and accessories.
 *
 * One palette for all of them, so "black" means the same thing everywhere
 * and the UI can learn it once.
 *
 * `word` is the word the provider reads; `swatch` is the colour the picker
 * shows, so the user does not have to read the name to find the colour.
 */
export const COLORS = [
  { id: "black", label: "Black", word: "black", swatch: "#171717" },
  // The three hair colours that used to have spaces in their ids. The old
  // spelling is kept as an alias so that every saved preference and every
  // existing gallery row still resolves — see `optionById`.
  { id: "dark-brown", label: "Dark Brown", word: "dark brown", swatch: "#4a3020", legacyIds: ["dark brown"] },
  { id: "light-brown", label: "Light Brown", word: "light brown", swatch: "#8b5a2b", legacyIds: ["light brown"] },
  { id: "blonde", label: "Blonde", word: "blonde", swatch: "#e0b64a" },
  { id: "platinum-blonde", label: "Platinum Blonde", word: "platinum blonde", swatch: "#e8e1cf", legacyIds: ["platinum blonde"] },
  { id: "auburn", label: "Auburn Red", word: "auburn red", swatch: "#9c3d1a" },
  { id: "pink", label: "Pink", word: "pink", swatch: "#f472b6" },
  { id: "blue", label: "Blue", word: "blue", swatch: "#3b82f6" },
  { id: "navy", label: "Navy", word: "navy blue", swatch: "#1e2f52" },
  { id: "teal", label: "Teal", word: "teal", swatch: "#14b8a6" },
  { id: "purple", label: "Purple", word: "purple", swatch: "#a855f7" },
  { id: "silver", label: "Silver", word: "silver", swatch: "#c8ccd4" },
  { id: "grey", label: "Grey", word: "grey", swatch: "#8b8b8b" },
  { id: "green", label: "Green", word: "green", swatch: "#22c55e" },
  { id: "olive", label: "Olive", word: "olive green", swatch: "#6b7a3a" },
  { id: "yellow", label: "Yellow", word: "yellow", swatch: "#facc15" },
  { id: "orange", label: "Orange", word: "orange", swatch: "#f97316" },
  { id: "red", label: "Red", word: "red", swatch: "#dc2626" },
  { id: "burgundy", label: "Burgundy", word: "burgundy", swatch: "#6d1f2c" },
  { id: "brown", label: "Brown", word: "brown", swatch: "#7b4a2d" },
  { id: "tan", label: "Tan", word: "tan", swatch: "#c98b5e" },
  { id: "beige", label: "Beige", word: "beige", swatch: "#e0d3b8" },
  { id: "cream", label: "Cream", word: "cream", swatch: "#f5efdc" },
  { id: "gold", label: "Gold", word: "gold", swatch: "#d4af37" },
  { id: "multicolor", label: "Multicoloured", word: "multicoloured", swatch: "#f43f5e" },
];

/**
 * A colour aspect, for the noun the colour belongs to.
 *
 * The same colour reads differently on different things — "black hair" and
 * "black clothes" — so the noun is part of the phrase rather than something
 * the option carries.
 */
function colorAspect(id, label, noun) {
  return {
    id,
    label,
    verb: "Give them {phrase}.",
    options: [
      // "Keep the colour they already have" has to be on offer, or picking a
      // new haircut would silently also repaint their hair.
      keepOption("Keep the original colour"),
      ...COLORS.map((color) => ({
        id: color.id,
        label: color.label,
        prompt: `${color.word} ${noun}`,
        swatch: color.swatch,
        // Only carried when the colour has one.
        ...(color.legacyIds ? { legacyIds: color.legacyIds } : {}),
      })),
    ],
  };
}

/**
 * The "leave it as it is" option.
 *
 * `prompt: null` is the whole meaning: the category is not mentioned in the
 * prompt at all, and it releases nothing, so the reference photo's own
 * version of it survives.
 */
function keepOption(label = "Keep as it is") {
  return { id: "none", label, prompt: null };
}

/* ── The categories ──────────────────────────────────────────────────────── */

/**
 * Everything the user can change, in the order the Studio shows them.
 *
 * The order is the order of the body from the top down, then the scene
 * around it — hair, then what is worn, then how the person is standing and
 * feeling, then where they are.
 */
export const CATEGORIES = [
  /* ── 1. Hair ─────────────────────────────────────────────────────────── */
  {
    id: "hair",
    label: "Hair",
    icon: "cut",
    summary: "Cut, length and colour",
    aspects: [
      {
        id: "style",
        label: "Style",
        verb: "Give them {phrase}.",
        options: [
          keepOption("Keep their hair"),
          { id: "short", label: "Short", prompt: "short, neat hair" },
          { id: "medium", label: "Medium Length", prompt: "shoulder-length hair" },
          { id: "long", label: "Long", prompt: "long, flowing hair" },
          { id: "curly", label: "Curly", prompt: "thick, bouncy curly hair" },
          { id: "wavy", label: "Wavy", prompt: "long wavy hair with loose waves" },
          { id: "straight", label: "Straight", prompt: "straight, sleek hair" },
          { id: "pixie", label: "Pixie Cut", prompt: "a short pixie cut" },
          { id: "bob", label: "Classic Bob", prompt: "a sleek chin-length bob" },
          { id: "buzzcut", label: "Buzz Cut", prompt: "a close buzz cut" },
          { id: "bald", label: "Bald / Clean Shaved", prompt: "a shaved head" },
          { id: "undercut", label: "Undercut", prompt: "an undercut with shaved sides" },
          { id: "braided", label: "Braided", prompt: "hair braided into a plait" },
          { id: "ponytail", label: "Ponytail", prompt: "hair pulled back into a ponytail" },
          { id: "top-knot", label: "Top Knot", prompt: "hair tied up in a top knot" },
          { id: "space-buns", label: "Space Buns", prompt: "hair styled into two space buns" },
          { id: "afro", label: "Afro", prompt: "a rounded afro" },
          { id: "mohawk", label: "Mohawk", prompt: "a mohawk haircut" },
          { id: "dreadlocks", label: "Dreadlocks", prompt: "long dreadlocks" },
          { id: "bangs", label: "Straight Bangs", prompt: "straight blunt bangs across the forehead" },
          { id: "curtain-bangs", label: "Curtain Bangs", prompt: "curtain bangs at the sides of the head" },
          { id: "beehive", label: "Beehive", prompt: "a tall beehive hairstyle" },
        ],
      },
      colorAspect("color", "Colour", "hair"),
    ],
  },

  /* ── 2. Clothes ──────────────────────────────────────────────────────── */
  {
    id: "outfit",
    label: "Clothes",
    icon: "shirt",
    summary: "The garment they are wearing",
    aspects: [
      {
        id: "garment",
        label: "Garment",
        verb: "Give them {phrase}.",
        options: [
          keepOption("Keep their clothes"),
          { id: "t-shirt", label: "T-Shirt", prompt: "a plain t-shirt" },
          { id: "tank-top", label: "Tank Top", prompt: "a tank top" },
          { id: "crop-top", label: "Crop Top", prompt: "a cropped top" },
          { id: "hoodie", label: "Hoodie", prompt: "a hoodie" },
          { id: "sweatshirt", label: "Sweatshirt", prompt: "a sweatshirt" },
          { id: "sweater", label: "Sweater", prompt: "a knitted sweater" },
          { id: "cardigan", label: "Cardigan", prompt: "a cardigan" },
          { id: "blouse", label: "Blouse", prompt: "a light blouse" },
          { id: "dress-shirt", label: "Dress Shirt", prompt: "a button-up dress shirt" },
          { id: "suit", label: "Suit", prompt: "a tailored suit" },
          { id: "blazer", label: "Blazer", prompt: "a tailored blazer" },
          { id: "waistcoat", label: "Waistcoat", prompt: "a waistcoat over a shirt" },
          { id: "leather-jacket", label: "Leather Jacket", prompt: "a leather jacket" },
          { id: "denim-jacket", label: "Denim Jacket", prompt: "a denim jacket" },
          { id: "bomber-jacket", label: "Bomber Jacket", prompt: "a bomber jacket" },
          { id: "trench-coat", label: "Trench Coat", prompt: "a trench coat" },
          { id: "wool-coat", label: "Wool Coat", prompt: "a long wool coat" },
          { id: "puffer-jacket", label: "Puffer Jacket", prompt: "a quilted puffer jacket" },
          { id: "kimono", label: "Kimono", prompt: "a silk kimono" },
          { id: "dress", label: "Dress", prompt: "a fitted dress" },
          { id: "midi-dress", label: "Midi Dress", prompt: "a midi dress" },
          { id: "maxi-dress", label: "Maxi Dress", prompt: "a flowing maxi dress" },
          { id: "gown", label: "Evening Gown", prompt: "a floor-length evening gown" },
          { id: "jumpsuit", label: "Jumpsuit", prompt: "a tailored jumpsuit" },
          { id: "tracksuit", label: "Tracksuit", prompt: "a matching tracksuit" },
          { id: "athletic-wear", label: "Athletic Wear", prompt: "fitted athletic wear" },
          { id: "swimwear", label: "Swimwear", prompt: "a one-piece swimsuit" },
          { id: "bikini", label: "Bikini", prompt: "a bikini" },
          { id: "bathrobe", label: "Bathrobe", prompt: "a soft bathrobe" },
          { id: "apron", label: "Apron", prompt: "an apron" },
          { id: "uniform", label: "Uniform", prompt: "a neat uniform" },
          { id: "business-wear", label: "Business Wear", prompt: "smart business wear" },
          { id: "evening-wear", label: "Evening Wear", prompt: "an elegant evening outfit" },
        ],
      },
      colorAspect("color", "Colour", "clothes"),
    ],
  },

  /* ── 3. Shoes ────────────────────────────────────────────────────────── */
  {
    id: "shoes",
    label: "Shoes",
    icon: "shoe",
    summary: "What is on their feet",
    aspects: [
      {
        id: "type",
        label: "Type",
        verb: "Give them {phrase}.",
        options: [
          keepOption("Keep their shoes"),
          { id: "barefoot", label: "Barefoot", prompt: "barefoot" },
          { id: "sneakers", label: "Sneakers", prompt: "sneakers" },
          { id: "running-shoes", label: "Running Shoes", prompt: "running shoes" },
          { id: "high-tops", label: "High-Tops", prompt: "high-top sneakers" },
          { id: "canvas-shoes", label: "Canvas Shoes", prompt: "canvas shoes" },
          { id: "boots", label: "Boots", prompt: "leather boots" },
          { id: "ankle-boots", label: "Ankle Boots", prompt: "ankle boots" },
          { id: "combat-boots", label: "Combat Boots", prompt: "combat boots" },
          { id: "heels", label: "High Heels", prompt: "high heels" },
          { id: "stilettos", label: "Stilettos", prompt: "stiletto heels" },
          { id: "wedges", label: "Wedge Sandals", prompt: "wedge sandals" },
          { id: "flats", label: "Flats", prompt: "flat shoes" },
          { id: "loafers", label: "Loafers", prompt: "loafers" },
          { id: "oxfords", label: "Oxfords", prompt: "oxford shoes" },
          { id: "dress-shoes", label: "Dress Shoes", prompt: "polished dress shoes" },
          { id: "sandals", label: "Sandals", prompt: "sandals" },
          { id: "flip-flops", label: "Flip-Flops", prompt: "flip-flops" },
          { id: "espadrilles", label: "Espadrilles", prompt: "espadrille sandals" },
          { id: "cleats", label: "Cleats", prompt: "sports cleats" },
          { id: "slippers", label: "Slippers", prompt: "slippers" },
        ],
      },
      colorAspect("color", "Colour", "shoes"),
    ],
  },

  /* ── 4. Accessories — the only multi-select category ─────────────────── */
  {
    id: "accessories",
    label: "Accessories",
    icon: "sparkles",
    summary: "Anything else worn on the body",
    // Several at once: a hat, glasses and a necklace are not alternatives.
    multi: true,
    // The measured cap — see MAX_ACCESSORIES above.
    maxItems: MAX_ACCESSORIES,
    // The one option that cannot be combined with the others. Picking "no
    // accessories" together with a hat would be asking for two different
    // things, so the server refuses that combination.
    exclusive: "none",
    aspects: [
      {
        id: "item",
        label: "Wearing",
        verb: "Give them {phrase}.",
        // The one aspect where the user picks a set rather than a single
        // option.
        multi: true,
        options: [
          // The one way to *remove* what the person is already wearing.
          // It cannot be picked alongside anything else.
          { id: "none", label: "No Accessories", prompt: "no accessories" },
          { id: "beanie", label: "Beanie", prompt: "a knitted beanie" },
          { id: "flat-cap", label: "Flat Cap", prompt: "a flat cap" },
          { id: "baseball-cap", label: "Baseball Cap", prompt: "a baseball cap" },
          { id: "bucket-hat", label: "Bucket Hat", prompt: "a bucket hat" },
          { id: "fedora", label: "Fedora", prompt: "a fedora hat" },
          { id: "wide-brim-hat", label: "Wide-Brim Hat", prompt: "a wide-brimmed sun hat" },
          { id: "headscarf", label: "Headscarf", prompt: "a silk headscarf" },
          { id: "bandana", label: "Bandana", prompt: "a bandana" },
          { id: "headphones", label: "Headphones", prompt: "a pair of headphones" },
          { id: "sunglasses", label: "Sunglasses", prompt: "sunglasses" },
          { id: "glasses", label: "Glasses", prompt: "a pair of glasses" },
          { id: "round-glasses", label: "Round Glasses", prompt: "round wire-frame glasses" },
          { id: "earrings", label: "Earrings", prompt: "small earrings" },
          { id: "necklace", label: "Necklace", prompt: "a delicate necklace" },
          { id: "pendant", label: "Pendant", prompt: "a pendant necklace" },
          { id: "choker", label: "Choker", prompt: "a choker necklace" },
          { id: "bracelet", label: "Bracelet", prompt: "a slim bracelet" },
          { id: "watch", label: "Watch", prompt: "a wristwatch" },
          { id: "ring", label: "Ring", prompt: "a simple ring" },
          { id: "scarf", label: "Scarf", prompt: "a wrapped scarf" },
          { id: "tie", label: "Necktie", prompt: "a neatly knotted necktie" },
          { id: "bow-tie", label: "Bow Tie", prompt: "a bow tie" },
          { id: "gloves", label: "Gloves", prompt: "a pair of gloves" },
          { id: "belt", label: "Belt", prompt: "a leather belt" },
          { id: "backpack", label: "Backpack", prompt: "a small backpack" },
          { id: "handbag", label: "Handbag", prompt: "a handbag" },
          { id: "shoulder-bag", label: "Shoulder Bag", prompt: "a shoulder bag" },
          { id: "socks", label: "Socks", prompt: "plain socks" },
          { id: "tights", label: "Tights", prompt: "dark tights" },
          { id: "stockings", label: "Stockings", prompt: "sheer stockings" },
          { id: "suspenders", label: "Suspenders", prompt: "braces" },
          { id: "mask", label: "Face Mask", prompt: "a face mask" },
          { id: "badge", label: "Badge", prompt: "a small badge pinned to their outfit" },
          { id: "tattoo", label: "Tattoo", prompt: "a visible tattoo" },
          { id: "piercing", label: "Piercing", prompt: "a small piercing" },
          { id: "freckles", label: "Freckles", prompt: "visible freckles" },
          { id: "makeup", label: "Makeup", prompt: "visible makeup" },
          { id: "nail-polish", label: "Nail Polish", prompt: "painted nails" },
        ],
      },
      colorAspect("color", "Colour", "accessories"),
    ],
  },

  /* ── 5. Pose ─────────────────────────────────────────────────────────── */
  {
    id: "pose",
    label: "Pose",
    icon: "pose",
    summary: "How they are standing or sitting",
    // A new pose means a new body shape in the frame: the camera cannot stay
    // exactly where it was, and the head may move with the body.
    releases: ["pose", "cameraAngle", "framing", "headPosition"],
    aspects: [
      {
        id: "pose",
        label: "Pose",
        verb: "Show them {phrase}.",
        options: [
          keepOption("Keep their pose"),
          { id: "standing", label: "Standing", prompt: "standing upright and relaxed", framing: "full-body" },
          { id: "standing-straight", label: "Standing Straight", prompt: "standing straight with their arms at their sides", framing: "full-body" },
          { id: "crossed-arms", label: "Arms Crossed", prompt: "standing with their arms crossed", framing: "full-body" },
          { id: "hands-on-hips", label: "Hands on Hips", prompt: "standing with their hands on their hips", framing: "full-body" },
          { id: "leaning", label: "Leaning", prompt: "leaning to one side with a relaxed stance", framing: "full-body" },
          { id: "sitting", label: "Sitting", prompt: "sitting down", framing: "half-body" },
          { id: "sitting-crossed-legs", label: "Sitting, Cross-Legged", prompt: "sitting cross-legged", framing: "full-body" },
          { id: "sitting-knees-up", label: "Sitting, Knees Up", prompt: "sitting with their knees drawn up", framing: "half-body" },
          { id: "kneeling", label: "Kneeling", prompt: "kneeling on one knee", framing: "full-body" },
          { id: "squatting", label: "Squatting", prompt: "crouched down in a squat", framing: "full-body" },
          { id: "crouching", label: "Crouching", prompt: "crouching low to the ground", framing: "full-body" },
          { id: "lying-side", label: "Lying on Their Side", prompt: "lying on their side", framing: "full-body" },
          { id: "lying-back", label: "Lying on Their Back", prompt: "lying on their back", framing: "full-body" },
          { id: "lying-down", label: "Lying Down", prompt: "lying down", framing: "full-body" },
          { id: "walking", label: "Walking", prompt: "caught mid-stride while walking", framing: "full-body" },
          { id: "running", label: "Running", prompt: "caught mid-stride while running", framing: "full-body" },
          { id: "jumping", label: "Jumping", prompt: "caught mid-air in a jump", framing: "full-body" },
          { id: "dancing", label: "Dancing", prompt: "caught mid-movement while dancing", framing: "full-body" },
          { id: "arms-raised", label: "Arms Raised", prompt: "standing with both arms raised", framing: "full-body" },
          { id: "waving", label: "Waving", prompt: "waving with one hand raised", framing: "half-body" },
          { id: "peace-sign", label: "Peace Sign", prompt: "holding up a peace sign", framing: "half-body" },
          { id: "thumbs-up", label: "Thumbs Up", prompt: "giving a thumbs up", framing: "half-body" },
          { id: "pointing", label: "Pointing", prompt: "pointing one hand towards the camera", framing: "half-body" },
          { id: "side-profile", label: "Side Profile", prompt: "turned in side profile", framing: "half-body" },
          { id: "back-view", label: "Back View", prompt: "seen from behind", framing: "full-body" },
          { id: "over-shoulder", label: "Over the Shoulder", prompt: "glancing back over their shoulder", framing: "half-body" },
        ],
      },
    ],
  },

  /* ── 6. Emotion ──────────────────────────────────────────────────────── */
  {
    id: "emotion",
    label: "Expression",
    icon: "emotion",
    summary: "What they look like they are feeling",
    // A new expression changes the face but not the face's structure.
    releases: ["expression"],
    aspects: [
      {
        id: "emotion",
        label: "Expression",
        verb: "Show them with {phrase}.",
        options: [
          keepOption("Keep their expression"),
          { id: "neutral", label: "Neutral", prompt: "a calm, neutral expression" },
          { id: "smiling", label: "Smiling", prompt: "a warm, closed-mouth smile" },
          { id: "big-smile", label: "Big Smile", prompt: "a broad, joyful smile" },
          { id: "laughing", label: "Laughing", prompt: "an open, joyful laugh" },
          { id: "serious", label: "Serious", prompt: "a serious, focused expression" },
          { id: "sad", label: "Sad", prompt: "a downcast, sad expression" },
          { id: "crying", label: "Crying", prompt: "a tearful expression with tears in their eyes" },
          { id: "angry", label: "Angry", prompt: "an angry, tense expression" },
          { id: "surprised", label: "Surprised", prompt: "a surprised, wide-eyed expression" },
          { id: "worried", label: "Worried", prompt: "a worried, furrowed-brow expression" },
          { id: "anxious", label: "Anxious", prompt: "an anxious, tense expression" },
          { id: "thoughtful", label: "Thoughtful", prompt: "a thoughtful, distant expression" },
          { id: "confused", label: "Confused", prompt: "a confused, questioning expression" },
          { id: "disgusted", label: "Disgusted", prompt: "a disgusted expression" },
          { id: "sleepy", label: "Sleepy", prompt: "a sleepy, drowsy expression" },
          { id: "tired", label: "Tired", prompt: "a tired, weary expression" },
          { id: "smug", label: "Smug", prompt: "a smug, self-satisfied expression" },
          { id: "determined", label: "Determined", prompt: "a determined, resolute expression" },
          { id: "excited", label: "Excited", prompt: "an excited, bright expression" },
          { id: "shy", label: "Shy", prompt: "a shy, bashful expression" },
          { id: "blissful", label: "Blissful", prompt: "a blissful, contented expression" },
          { id: "focused", label: "Focused", prompt: "a focused, intent expression" },
          { id: "sceptical", label: "Sceptical", prompt: "a sceptical, raised-eyebrow expression" },
        ],
      },
    ],
  },

  /* ── 7. Background ───────────────────────────────────────────────────── */
  {
    id: "background",
    label: "Background",
    icon: "background",
    summary: "Where they are and the light on them",
    // A new scene replaces the background and the light with it.
    releases: ["background"],
    aspects: [
      {
        id: "scene",
        label: "Scene",
        verb: "Put them {phrase}.",
        options: [
          keepOption("Keep their background"),
          { id: "studio", label: "Photography Studio", prompt: "in a photography studio" },
          { id: "plain-white", label: "Plain White", prompt: "against a plain white backdrop" },
          { id: "gradient", label: "Gradient", prompt: "against a soft gradient backdrop" },
          { id: "seamless", label: "Seamless Backdrop", prompt: "against a seamless studio backdrop" },
          { id: "street", label: "City Street", prompt: "on a city street" },
          { id: "city-night", label: "City at Night", prompt: "on a city street at night" },
          { id: "rooftop", label: "Rooftop", prompt: "on a city rooftop" },
          { id: "cafe", label: "Café", prompt: "in a cosy café" },
          { id: "restaurant", label: "Restaurant", prompt: "in a restaurant" },
          { id: "office", label: "Office", prompt: "in a modern office" },
          { id: "bedroom", label: "Bedroom", prompt: "in a bedroom" },
          { id: "living-room", label: "Living Room", prompt: "in a living room" },
          { id: "library", label: "Library", prompt: "in a library" },
          { id: "gym", label: "Gym", prompt: "in a gym" },
          { id: "park", label: "Park", prompt: "in a park" },
          { id: "garden", label: "Garden", prompt: "in a garden" },
          { id: "forest", label: "Forest", prompt: "in a forest" },
          { id: "mountains", label: "Mountains", prompt: "in front of mountains" },
          { id: "beach", label: "Beach", prompt: "on a beach" },
          { id: "desert", label: "Desert", prompt: "in a desert" },
          { id: "snow", label: "Snowy Field", prompt: "in a snowy field" },
          { id: "countryside", label: "Countryside", prompt: "in the countryside" },
          { id: "ruins", label: "Ancient Ruins", prompt: "among ancient ruins" },
          { id: "castle", label: "Castle Hall", prompt: "in a stone castle hall" },
          { id: "space", label: "Outer Space", prompt: "against the backdrop of outer space" },
          { id: "alien", label: "Alien Planet", prompt: "on an alien planet" },
          { id: "cyberpunk", label: "Neon Cyberpunk", prompt: "on a neon-lit cyberpunk street" },
          { id: "party", label: "Party", prompt: "at a party" },
          { id: "subway", label: "Subway Station", prompt: "in a subway station" },
          { id: "airport", label: "Airport", prompt: "at an airport" },
        ],
      },
      {
        id: "lighting",
        label: "Lighting",
        verb: "Light them {phrase}.",
        options: [
          keepOption("Keep the original lighting"),
          { id: "daylight", label: "Natural Daylight", prompt: "in bright natural daylight" },
          { id: "golden-hour", label: "Golden Hour", prompt: "in warm golden-hour sunlight" },
          { id: "blue-hour", label: "Blue Hour", prompt: "in the cool blue light of dusk" },
          { id: "night", label: "Night", prompt: "at night" },
          { id: "softbox", label: "Studio Softbox", prompt: "in soft studio lighting" },
          { id: "dramatic", label: "Dramatic Shadows", prompt: "under dramatic, high-contrast lighting" },
          { id: "neon", label: "Neon", prompt: "in colourful neon light" },
          { id: "backlit", label: "Backlit", prompt: "in backlight, with light behind them" },
          { id: "overcast", label: "Overcast", prompt: "under a soft overcast sky" },
          { id: "candlelight", label: "Candlelight", prompt: "in warm candlelight" },
          { id: "moonlight", label: "Moonlight", prompt: "in cool moonlight" },
        ],
      },
    ],
  },

  /* ── 8. Build ────────────────────────────────────────────────────────── */
  {
    id: "build",
    label: "Build",
    icon: "build",
    summary: "Their body shape",
    // Optional, and the one that moves the identity most: a build change is
    // the closest this comes to asking for a different person.
    //
    // It releases the identity claim as well as the framing. "As the same
    // identity" and "do not redesign them" contradict "give them an athletic
    // build" — and MiniMax's identity policy is exactly about that. The
    // measured result: the same prompt with the claim and a build change was
    // stopped by the provider's safety check, and the same prompt without the
    // claim came back with a picture.
    releases: ["framing", "identityClaim"],
    aspects: [
      {
        id: "build",
        label: "Build",
        verb: "Give them {phrase}.",
        options: [
          keepOption("Keep their build"),
          { id: "slim", label: "Slim", prompt: "a slimmer build" },
          { id: "athletic", label: "Athletic", prompt: "an athletic build" },
          { id: "muscular", label: "Muscular", prompt: "a muscular build" },
          { id: "curvy", label: "Curvy", prompt: "a curvier figure" },
          { id: "tall", label: "Tall", prompt: "a tall, long-limbed build" },
          { id: "petite", label: "Petite", prompt: "a petite build" },
          { id: "plus-size", label: "Plus Size", prompt: "a fuller build" },
          { id: "broad", label: "Broad-Shouldered", prompt: "a broad-shouldered build" },
        ],
      },
    ],
  },
];

/* ── Look-ups ────────────────────────────────────────────────────────────── */

/** The ids of every category. */
export const CATEGORY_IDS = CATEGORIES.map((category) => category.id);

/** A category by its id, or null. */
export function categoryById(id) {
  return CATEGORIES.find((category) => category.id === id) || null;
}

/**
 * An option by its ids, or null.
 *
 * The server validates a selection with this, so that a request cannot ask
 * for an option that does not exist — and, more importantly, cannot ask for
 * an option with a *prompt* the client made up.
 *
 * An option's old spelling still resolves. The three hair colours that used
 * to have spaces in their ids (`dark brown`) were saved that way, and the
 * rows and preferences that carry them are still in the database.
 */
export function optionById(categoryId, aspectId, optionId) {
  const category = categoryById(categoryId);
  if (!category) return null;
  const aspect = category.aspects.find((a) => a.id === aspectId);
  if (!aspect) return null;
  return (
    aspect.options.find((option) => option.id === optionId) ||
    aspect.options.find((option) => option.legacyIds?.includes(optionId)) ||
    null
  );
}

/**
 * Every option id in a category, across all of its aspects.
 *
 * Used to check that a selection only names options that exist. The old
 * spellings are in the list too, so that a saved preference validates.
 */
export function optionIds(categoryId) {
  const category = categoryById(categoryId);
  if (!category) return [];
  return category.aspects.flatMap((aspect) =>
    aspect.options.flatMap((option) => [option.id, ...(option.legacyIds || [])])
  );
}

/**
 * The sentence an option makes inside its aspect.
 *
 * The builder calls this once per chosen option, so the templates live with
 * the data rather than in a switch statement somewhere else.
 */
export function phraseFor(aspect, option) {
  return aspect.verb.replace("{phrase}", option.prompt);
}

/* ── The preserve clauses ────────────────────────────────────────────────── */

/**
 * The parts of the reference photo the prompt can ask the provider to keep.
 *
 * These are the pieces of "reproduce the reference photo exactly". A
 * category that the user changes releases the clauses it is allowed to
 * change, and the rest stay in the prompt. The face is never released by
 * anything: the face is the identity, and the whole point of the reference
 * is that it survives.
 */
export const PRESERVE_CLAUSES = {
  headPosition: "head position",
  cameraAngle: "camera angle",
  pose: "pose",
  expression: "facial expression",
  framing: "framing",
  background: "background",
};

/**
 * The identity protection that always stays, whatever the user changes.
 *
 * This deliberately does not say "keep the face unchanged". A requested
 * expression is supposed to change the face's appearance; what must survive
 * is who the person is, not whether they are smiling or crying.
 */
export const IDENTITY_CLAUSE =
  "Preserve their identity, facial structure and skin tone.";

/**
 * The identity *claim* — the sentences at the head of the prompt that call
 * the reference the same person and refuse to redesign them.
 *
 * It is not in `PRESERVE_CLAUSES` because it is not something the prompt
 * keeps; it is something the prompt *says*. But it is releasable all the
 * same, and only by the build category.
 *
 * The reason is that the claim and a body change contradict each other.
 * "As the same identity, do not redesign them" together with "give them an
 * athletic build" asks for two different people in one sentence, and
 * MiniMax has an identity policy for exactly that. Measured against the
 * live provider: the prompt with the claim and a build change came back with
 * every image stopped by the safety check, and the same prompt with the
 * claim removed came back with a picture.
 *
 * The face clause is untouched by this. Releasing the claim says the
 * provider need not treat the result as the same person; it does not say the
 * face may change, and the face clause still says it may not.
 */
export const IDENTITY_CLAIM_CLAUSE = "identityClaim";
