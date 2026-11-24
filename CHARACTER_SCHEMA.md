# The character schema — from a hairstyle swap tool to a character studio

**Status:** built locally, awaiting the owner's go-ahead to ship. The
catalogue, the prompt builder, the API, the database columns and both picker
surfaces (Studio and dashboard Preferences) are written; the build, the lint
and the test suites pass. What has **not** been done: the two new columns have
not been pushed to the database, nothing has been committed, and no live
generation has been run. Section 10's five decisions are answered (1 yes,
2 yes, 3 keep it, 4 yes, 5 keep it) and built as recommended.

---

## 1. What is being asked for

The site changes one thing about a person: their hair. The request is to make it
change **the whole character** instead:

| | Before | After |
|---|---|---|
| Hair | cut + colour | cut + colour (unchanged, plus more cuts) |
| Clothes | — | garment + colour |
| Shoes | — | type + colour |
| Accessories | — | any number, worn together |
| Pose | — | standing, kneeling, lying, and so on |
| Expression | — | smiling, crying, thinking, and so on |
| Background | — | scene + lighting |
| Build | — | optional, and the riskiest of all |

The mechanism is the same in every case: **the user picks from a list of fixed
values, and the server turns those picks into the instruction the image provider
reads.** No free text is needed to change the character, which is what keeps the
result reliable — the provider has a fixed vocabulary to work from instead of
being asked to interpret an instruction.

### The one problem this creates, and the fix

The current prompt is written for a single change. It says:

> *"Reproduce the reference photo exactly: the same head position, the same camera
> angle, the same pose, the same expression, the same framing and the same
> background. Change only their hairstyle to a …"*

That is fine when hair is the only thing on offer. It is **self-contradictory**
the moment pose or background are on offer: asking for "the same pose" and "a
kneeling pose" in one prompt means the provider has to pick one, and it will not
pick the one the user wanted.

So the keep-list can no longer be a fixed sentence. It has to be **derived from
what the user actually changed**:

- change the hair → keep the pose, the expression, the background, the framing
- change the pose → *stop* asking to keep the pose, the camera angle, the framing
  and the head position
- change the expression → stop asking to keep the expression
- change the background → stop asking to keep the background

That is what the `releases` field on each option is for. It is the whole design
of this document.

---

## 2. The categories and their items

Eight categories. The full list lives in `src/lib/character-options.js` — this
section is the summary.

### 2.1 Hair — `hair`

| Aspect | Items |
|---|---|
| **style** | keep as it is · short · medium length · long · curly · wavy · straight · pixie cut · classic bob · buzz cut · bald / clean shaved · undercut · braided · ponytail · top knot · space buns · afro · mohawk · dreadlocks · straight bangs · curtain bangs · beehive |
| **colour** | the shared palette (25 colours) |

The nine existing style ids (`short`, `medium`, `long`, `curly`, `pixie`, `bob`,
`buzzcut`, `bald`, `undercut`) are kept **verbatim**, so every saved preference and
every existing gallery row still resolves. The new ones are added alongside.

### 2.2 Clothes — `outfit`

| Aspect | Items |
|---|---|
| **garment** | keep as it is · t-shirt · tank top · crop top · hoodie · sweatshirt · sweater · cardigan · blouse · dress shirt · suit · blazer · waistcoat · leather jacket · denim jacket · bomber jacket · trench coat · wool coat · puffer jacket · kimono · dress · midi dress · maxi dress · evening gown · jumpsuit · tracksuit · athletic wear · swimwear · bikini · bathrobe · apron · uniform · business wear · evening wear |
| **colour** | the shared palette |

### 2.3 Shoes — `shoes`

| Aspect | Items |
|---|---|
| **type** | keep as it is · barefoot · sneakers · running shoes · high-tops · canvas shoes · boots · ankle boots · combat boots · high heels · stilettos · wedge sandals · flats · loafers · oxfords · dress shoes · sandals · flip-flops · espadrilles · cleats · slippers |
| **colour** | the shared palette |

### 2.4 Accessories — `accessories`

**Multi-select.** A hat, glasses and a necklace are not alternatives to one
another, so this is the one category where the user picks a *set*.

| Aspect | Items |
|---|---|
| **wearing** | no accessories · beanie · flat cap · baseball cap · bucket hat · fedora · wide-brim hat · headscarf · bandana · headphones · sunglasses · glasses · round glasses · earrings · necklace · pendant · choker · bracelet · watch · ring · scarf · necktie · bow tie · gloves · belt · backpack · handbag · shoulder bag · socks · tights · stockings · suspenders · face mask · badge · tattoo · piercing · freckles · makeup · nail polish |
| **colour** | the shared palette |

**"No accessories" is special.** It is the one way to *take off* what the person
is already wearing, and it cannot be picked alongside anything else — "no
accessories" together with "a beanie" is asking for two different things. The
server refuses that combination.

### 2.5 Pose — `pose`

**Single-select.** Releases the pose, the camera angle, the framing and the head
position.

keep as it is · standing · standing straight · arms crossed · hands on hips ·
leaning · sitting · sitting cross-legged · sitting knees up · kneeling ·
squatting · crouching · lying on side · lying on back · lying down · walking ·
running · jumping · dancing · arms raised · waving · peace sign · thumbs up ·
pointing · side profile · back view · over the shoulder

### 2.6 Expression — `emotion`

**Single-select.** Releases the expression only.

keep as it is · neutral · smiling · big smile · laughing · serious · sad · crying
· angry · surprised · worried · anxious · thoughtful · confused · disgusted ·
sleepy · tired · smug · determined · excited · shy · blissful · focused ·
sceptical

### 2.7 Background — `background`

| Aspect | Items |
|---|---|
| **scene** | keep as it is · photography studio · plain white · gradient · seamless backdrop · city street · city at night · rooftop · café · restaurant · office · bedroom · living room · library · gym · park · garden · forest · mountains · beach · desert · snowy field · countryside · ancient ruins · castle hall · outer space · alien planet · neon cyberpunk · party · subway station · airport |
| **lighting** | keep original · natural daylight · golden hour · blue hour · night · studio softbox · dramatic shadows · neon · backlit · overcast · candlelight · moonlight |

Scene and lighting are separate axes on purpose: changing the *scene* should not
silently change the *light*, and a user who wants the same scene at golden hour
should be able to say exactly that.

### 2.8 Build — `build`

**Single-select. Optional. The riskiest category.**

keep as it is · slim · athletic · muscular · curvy · tall · petite · plus size ·
broad-shouldered

This is included because the request mentions "any other decors on his body", but
it is the one category that moves the identity the most — a build change is the
closest this gets to asking for a different person. It is also the one the
provider is least likely to honour faithfully. It is marked optional in section 10.

### 2.9 The shared colour palette

25 colours, one for all of hair, clothes, shoes and accessories: black · dark
brown · light brown · blonde · platinum blonde · auburn red · pink · blue · navy ·
teal · purple · silver · grey · green · olive · yellow · orange · red · burgundy ·
brown · tan · beige · cream · gold · multicoloured.

Each carries the word the provider reads and a swatch the picker shows, so the
user does not have to read the name to find the colour.

**Legacy ids.** The three existing hair colour ids contain spaces and are stored
that way on `User.preferredColor` and on existing rows: `dark brown`,
`light brown`, `platinum blonde`. The new ids are `dark-brown`, `light-brown`,
`platinum-blonde`. Each new colour carries its old spelling as an alias, so the
server accepts both and nothing breaks.

---

## 3. The catalogue shape

One category, with its aspects and their options:

```js
{
  id: "hair",                 // the id that is stored and sent
  label: "Hair",              // what the user reads
  icon: "cut",                // which icon the picker shows
  summary: "Cut, length and colour",
  multi: false,               // may the user pick more than one option?
  exclusive: "none",          // only on multi categories: the one option
                              // that cannot be combined with the others
  releases: ["pose", ...],    // which preserve clauses this category releases
  aspects: [
    {
      id: "style",            // the axis
      label: "Style",
      verb: "Give them {phrase}.",   // how its fragments become sentences
      options: [
        {
          id: "curly",        // the id that is stored and sent
          label: "Curly",     // what the user reads
          prompt: "thick, bouncy curly hair",   // what the provider reads
          swatch: "#000",                        // optional, for colours
          framing: "full-body",                 // optional, on pose options
          legacyIds: ["..."],                    // optional, old spellings
        }
      ]
    }
  ]
}
```

### The sentence templates

Each aspect carries a `verb`, and the option's `prompt` is dropped into it. This
is what lets one generic builder turn a selection into a prompt without knowing
what a "kneeling" or a "bikini" is.

| Aspect | Template | Result |
|---|---|---|
| hair.style, hair.color, outfit.*, shoes.*, accessories.*, build.* | `Give them {phrase}.` | "Give them a leather jacket." |
| pose.pose | `Show them {phrase}.` | "Show them kneeling on one knee." |
| emotion.emotion | `Show them with {phrase}.` | "Show them with a warm, closed-mouth smile." |
| background.scene | `Put them {phrase}.` | "Put them on a beach." |
| background.lighting | `Light them {phrase}.` | "Light them in warm golden-hour sunlight." |

Two rules make this work, and every fragment in the catalogue obeys them:

- **A fragment is a noun phrase that can follow the verb.** Not a sentence, not
  an instruction, and never something that needs the verb rewritten around it.
  "a pair of glasses", not "wearing glasses".
- **A fragment never names the person.** No face, no build, no age. A physical
  description in the prompt is exactly what invites the provider to invent a
  similar-looking stranger instead of the person in the photo.

### The other rules

- The `id` is what is stored and sent. It is a slug, and it does not change when
  the label does.
- The `prompt` never says "instead of" or "rather than". The provider needs to
  be told what to put there, not what to take away.
- Every aspect has a `none` option, which means "leave this exactly as it is in
  the photo". A user who only wants new shoes should be able to say so, and the
  prompt should then keep everything else.

---

## 4. The selection payload

What the browser sends, and what gets stored:

```json
{
  "hair":        { "style": "curly",  "color": "auburn" },
  "outfit":      { "garment": "leather-jacket", "color": "black" },
  "shoes":       { "type": "boots",   "color": "brown" },
  "accessories": { "item": ["glasses", "necklace"], "color": "gold" },
  "pose":        { "pose": "kneeling" },
  "emotion":     { "emotion": "smiling" },
  "background":  { "scene": "beach",  "lighting": "golden-hour" },
  "build":       { "build": "none" }
}
```

Rules:

- The client sends **ids only**. It never sends a prompt fragment, a colour
  word, or anything else the server would have to trust.
- The server looks every id up in its own catalogue. An id that does not exist
  is a **400**, not a silently ignored field.
- A single-select aspect carries a string; a multi-select aspect carries an
  array. `accessories.item` is the only multi-select aspect today.
- A missing category means "leave it as it is" — the same as `"none"`.
- An id may not appear in more than one aspect of the same category, and the
  exclusive option may not appear with any other option in its aspect.

---

## 5. The prompt contract

### 5.1 The preserve clauses

The keep-list is a registry of six clauses, each of which a category may
release:

| Clause | The phrase in the prompt | Released by |
|---|---|---|
| `headPosition` | "the same head position" | pose, build |
| `cameraAngle` | "the same camera angle" | pose |
| `pose` | "the same pose" | pose |
| `expression` | "the same expression" | emotion |
| `framing` | "the same framing" | pose, build |
| `background` | "the same background" | background |

The **face clause is not in the registry and cannot be released by anything**:
*"Keep their face, facial features, facial structure and skin tone unchanged."*
The identity is the one thing the reference photo is for, and the face is how
the provider recognises it.

### 5.2 How the prompt is built

**A hair change, and nothing else** — the closest thing to today's prompt:

> Use the person in the reference photo as the same identity. Do not redesign them
> or create a similar-looking new person. Give them thick, bouncy curly hair. Give
> them auburn red hair. Keep the same head position. Keep the same camera angle.
> Keep the same pose. Keep the same expression. Keep the same framing. Keep the
> same background. Keep their face, facial features, facial structure and skin tone
> unchanged.

**Everything at once** — hair, clothes, shoes, two accessories, a pose, an
expression, a background and a build:

> Use the person in the reference photo as the same identity. Do not redesign them
> or create a similar-looking new person. Give them thick, bouncy curly hair. Give
> them auburn red hair. Give them a leather jacket. Give them black clothes. Give
> them leather boots. Give them brown shoes. Give them a pair of glasses. Give them
> a delicate necklace. Give them a wristwatch. Give them gold accessories. Show
> them kneeling on one knee. Show them with a warm, closed-mouth smile. Put them
> on a beach. Light them in warm golden-hour sunlight. Give them an athletic
> build. Keep their face, facial features, facial structure and skin tone unchanged.

Note what happened to the keep-list: **it emptied out**. The pose change
released the pose, the camera angle, the framing and the head position; the
expression change released the expression; the background change released the
background. Nothing was left to keep but the face. That is correct — the user
changed everything that could be changed.

The order matters and is not negotiable:

- **The identity comes first**, so the provider reads it before anything that
  could pull it away.
- **The changes come before the keep-list.** The current code already puts the
  user's own words before the "keep" instructions, and the reason is that the
  "enhance" default asks for studio lighting — it should not have the last word
  over keeping the original angle.
- **The keep-list is derived, never fixed.** It only names the clauses that
  survived the releases.

### 5.3 What the provider already does, and what this relies on

MiniMax's `subject_reference` mode locks the **face and identity**. The measured
behaviour, from the live runs:

- the face survives — reliably;
- the **hairstyle does not** survive, which is why the hair has to be named
  explicitly in the prompt;
- the **pose and camera angle are not preserved** — which is why a pose change is
  a release, and why it is a release of the camera angle too;
- the background is mostly kept, but the provider likes to restyle it — which is
  why a background change is also a release.

The existing prompt rule still holds and is not changed here: **describe the
reference, don't describe a portrait.** The prompt never says "a high quality
professional photo of a woman with…". It says what to change and what to keep.

### 5.4 One rough edge

The colour clause names the category's noun rather than the specific item, so
"Give them leather boots." is followed by "Give them brown shoes." rather than
"Give them brown leather boots." The provider reads it as *brown footwear* and
gets it right, but it is a little loose. Fixing it would mean the builder
composing the colour into each item's phrase, which is per-category special
casing. The cost of leaving it is a slightly clumsy sentence; the cost of fixing
it is a builder that has to know the shape of every category. It is left loose.

---

## 6. Storage

### 6.1 On a creation row

One new column on `HairStyle`:

```prisma
model HairStyle {
  // ... the existing columns ...
  options       Json?   @db.Json
}
```

`options` holds the whole selection exactly as in section 4. It is nullable, so
every row created before this change still reads.

**`styleName` and `colorName` keep being written.** The dashboard's
`getUsageSummary` and `getOverview` group generations by those two columns, and
that grouping is what the Usage tab's chart is made of. They are filled from the
hair selection:

- `styleName` ← the hair style's **label** (`"Curly"`)
- `colorName` ← the hair colour's **label** (`"Auburn Red"`)

A row with no hair selection keeps the current defaults (`"short"`, `"black"`),
so the grouping stays complete. If the user changes only the clothes, the row
still counts under the hair it was generated with — which is correct, because
that is still what the hair *is*.

**`prompt` keeps holding the final rendered prompt.** It already does, and it
should: when a generation misbehaves, the exact instruction that produced it is
the first thing worth looking at.

### 6.2 On the user

A saved preference is the same shape:

```prisma
model User {
  // ... the existing columns ...
  preferredOptions Json?   @db.Json
}
```

It sits **alongside** `preferredStyle` and `preferredColor`, not instead of them.
Those two are still written, because they are still what the Preferences tab
reads today; `preferredOptions` is added for the new categories. When the user
has a full selection saved, it is applied to the Studio's pickers on load.

### 6.3 A note on the JSON columns

`Json` on a Postgres column is right here: the selection is read and written as
a whole, never queried by its contents, and it changes shape as categories are
added. Making it columns would mean a migration every time a category gains an
option. The one thing that must **not** happen is indexing it — the database
would have to index a value the client controls, for no benefit.

---

## 7. The prompt budget

MiniMax's cap is **1500 characters** (`MINIMAX.promptMaxLength`). The measured
lengths of the assembled prompt:

| Selection | Length |
|---|---|
| Hair only, style + colour (today's behaviour) | 411 |
| Everything at once, with 3 accessories | 639 |
| Every option in every category | 2,321 |

So the free text fits comfortably. A heavy selection of 639 characters plus the
current 500-character free-text limit is **1,139**, comfortably inside 1,500.

**`MAX_PROMPT_LENGTH` can stay at 500.** The earlier guess that it had to drop
to 300 was wrong — it assumed the keep-list survived every change, and it does
not.

The real constraint is the **accessories list**, because it is the only
multi-select one and each item adds a sentence:

| Accessories | Prompt | + 500 free text |
|---|---|---|
| 0 | 527 | 1,027 |
| 4 | 655 | 1,155 |
| 6 | 713 | 1,213 |
| 8 | 762 | 1,262 |
| 12 | 881 | 1,381 |
| 16 | 997 | 1,497 |
| 17 | — | **over the cap** |

Two rules follow, and both belong in the server rather than only in the UI:

1. **The server asserts the assembled prompt fits the provider's cap** before
   sending, and fails with a 400 and a readable message if it does not. It never
   lets the provider truncate it silently — truncation would cut the keep-list
   off the end, which is the worst possible place to lose it.
2. **The accessories picker is capped at 6 items.** Six leaves 287 characters of
   headroom under the cap with the full free-text budget; sixteen leaves three.

The free text also changes position. It stays in the prompt, but it moves to
**after** the changes and **before** the keep-list, so it cannot outvote the
parts that keep the person recognisable. And it is labelled as *additional
detail* rather than as a separate instruction.

---

## 8. The request and the API

`POST /api/generation` gains a field:

```json
{
  "inputImage": "data:image/jpeg;base64,...",
  "gender": "female",
  "sourceWidth": 1024,
  "sourceHeight": 1280,
  "options": {
    "hair": { "style": "curly", "color": "auburn" },
    "pose": { "pose": "kneeling" }
  },
  "customPrompt": "soft evening light"
}
```

`styleName` and `colorName` remain accepted for now, so the current client keeps
working while the new one is built. When `options` is present it wins; when it
is absent the server builds the hair-only prompt exactly as it does today.

**The server never trusts the client's labels.** It looks every id up in
`src/lib/character-options.js` and renders the prompt fragments itself. A client
that sends `"prompt": "make them look like someone else"` gets a 400.

**Validation order** — cheap checks first:

1. `inputImage` present, a JPEG/PNG data URL, within `MAX_INPUT_IMAGE_LENGTH`
2. `options` is an object; every category key is known; every aspect key is
   known for that category; every option id exists in that aspect
3. every value is the right *shape* (string for single-select, array of strings
   for multi-select); the exclusive option is not combined with others; the
   accessories count is within the limit
4. the assembled prompt fits the provider's cap
5. then: credits, the row, the provider call

A failure in steps 1–4 is a **400** and costs nothing. Only step 5 spends
credits.

### 8.1 The aspect ratio, and the full-body problem

Today `pickAspectRatio` forces the output ratio to match the source photo. That
was right when every result was a headshot. It breaks with a full-body pose:
a 1024×1280 headshot cropped to a standing figure is a figure three times
smaller than the frame, and the provider tends to reframe anyway.

Pose options therefore carry a `framing` hint — `full-body`, `half-body` or
`headshot` — and the server uses it to widen the ratio when the source is a
close crop (decision 4 in section 10: yes).

---

## 9. What changed

Done, locally. The database push and the deploy are still ahead.

| File | What changed |
|---|---|
| `src/lib/character-options.js` | **written** — the catalogue, checked |
| `src/lib/character-prompt.js` | **new** — builds the prompt from a selection, derives the keep-list, resolves the releases, asserts the cap |
| `scripts/test-character-prompt.mjs` | **new** — 53 checks against the builder and the catalogue, all passing |
| `src/lib/hairstyle-options.js` | **unchanged** — the old ids stay valid through `legacyIds` on the new catalogue instead of being folded in |
| `src/app/api/generation/route.js` | accepts `options`, validates it, uses the new prompt builder; the legacy `styleName`/`colorName` path is untouched |
| `src/app/api/creations/route.js` | the single-row read carries `options`, tolerating a database that lacks the column |
| `src/app/api/user/preferences/route.js` | accepts and validates `preferredOptions`; keeps the legacy style and colour fields in step |
| `src/lib/auth.js` | the session token carries `preferredOptions` |
| `src/components/OptionPicker.js` | **new** — the one picker both surfaces use, with a Studio palette and a dashboard palette |
| `src/app/page.js` | the pickers: eight categories instead of two dropdowns; the free-text box now says it is extra detail |
| `src/components/dashboard/PreferencesPanel.js` | the same picker, for saved preferences |
| `prisma/schema.prisma` | `HairStyle.options Json?` and `User.preferredOptions Json?` — **client generated, `db push` not run** |
| `src/lib/aspect-ratio.js` | honours the `framing` hint — widens, never narrows |
| `src/lib/security.js` | **unchanged** — the free-text cap stays at 500 |

Every read and write that touches the two new columns has a fallback for a
database that has not had them pushed yet, so the app generates and saves
whether or not the migration has run — the selection is simply what is
dropped. The migration itself is the one remaining step, and it is the
owner's to run.

---

## 10. The decisions — answered

Five things in this design were choices, not consequences. The owner's
answers — "1 yes, 2 yes, 3 keep it, 4 yes, 5 keep it" — confirmed all five
recommendations, and the build follows them.

**1. Accessories: multi-select, capped at 6.** ✅ *Yes.* A hat, glasses and a
necklace are worn together, and a list that forces one pick at a time is a
worse version of the same idea. The cap of 6 is measured, not guessed: it
keeps the whole prompt inside the provider's limit with the full free-text
budget. The cost is that the accessories picker is a row of toggles rather
than a dropdown, and that a user wanting seven accessories cannot have them.

**2. Accessories have their own colour.** ✅ *Yes.* The palette is shared and
the code is the same. The acknowledged complication stands: "gold glasses,
gold watch" reads differently from "gold accessories" — a single colour for
a whole set is a slight lie, accepted.

**3. Build stays.** ✅ *Keep it.* It is the category most likely to change who
the person is, and the provider is least reliable at it, so it is available
but never pre-selected — a deliberate choice rather than an accident.

**4. The aspect ratio honours the `framing` hint.** ✅ *Yes.* A full-body pose
in a headshot's ratio produces a small figure, so the ratio widens to `3:4`
or `2:3` when the source is a close crop. It only ever widens — a wide source
keeps its proportions.

**5. The free-text box stays at 500 characters.** ✅ *Keep it.* The earlier
suggestion of 300 was based on a bad estimate. With the keep-list derived
rather than fixed, a heavy selection measures 639 characters and 500 more of
free text still fits under the provider's 1,500. The server asserts the cap
anyway, so an over-long prompt is refused with a readable message rather than
silently truncated.

---

## 11. The item list, for reference

The catalogue is the source of truth. These are the measured counts:

| Category | Aspect | Options | Pickable |
|---|---|---|---|
| Hair | style | 22 | 21 |
| Hair | colour | 26 | 25 from the palette |
| Clothes | garment | 34 | 33 |
| Clothes | colour | 26 | 25 from the palette |
| Shoes | type | 21 | 20 |
| Shoes | colour | 26 | 25 from the palette |
| Accessories | wearing | 39 | 38 (including "no accessories") |
| Accessories | colour | 26 | 25 from the palette |
| Pose | pose | 27 | 26 |
| Expression | emotion | 24 | 23 |
| Background | scene | 31 | 30 |
| Background | lighting | 12 | 11 |
| Build | build | 9 | 8 |

**13 aspects, 323 option entries in all.** Of those, **310 are pickable** — the
other 13 are the "keep as it is" option on each aspect. A hundred of the
pickable ones are the **shared palette of 25 colours** drawn on four aspects,
which leaves **210 named choices** of their own.

The 13 "keep as it is" options produce no text at all: they are how the user
says "leave this alone". The one exception is accessories' "no accessories",
which produces text because it is a real choice — the one that takes something
off.
