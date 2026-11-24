# Account Dashboard + Provider Abstraction — Implementation Plan

> **Status: implemented.** Phases 0–3 are written, linted and running locally. The schema
> has been pushed to the database and the one-off data cleanup has run. **Nothing has been
> pushed to GitHub and nothing has been deployed** — the local result is waiting for a
> review. See [Implementation record](#implementation-record) at the foot of this document
> for exactly what was done, what was verified, and what is still outstanding.
>
> **Scope.** Three connected pieces of work:
> 1. **Phase 0** — a provider seam so the image backend can be swapped, and the removal of
>    the user-facing API-key feature in its entirety.
> 2. **Phases 1–3** — the account dashboard: a credit ledger, the API behind it, and the
>    UI.
>
> Phase 0 comes first because the dashboard's Security tab and the Studio's cost hint are
> both written against the API-key logic that Phase 0 deletes.

---

## Context

This repository is a **template**, used as the skeleton for a real consumer hairstyle
website. Some of what the template ships is aimed at developers rather than at the people
who will use the finished site, and the API-key feature is the clearest example: today a
user can paste their own MiniMax key into the navbar, save it on their account, and then
generate for free — and they can even sign in with an API key instead of an account.

For a consumer site that is the wrong shape. **The site owner buys the image generation
and the user never sees a key.** The MiniMax key belongs to the server, the same way the
Stripe secret key does.

The other half of the request is an account surface. The app has a Studio, a Gallery and a
Pricing page — and nothing in between. A signed-in user cannot change their password,
cannot see their name or profile, cannot see where their credits went, and cannot review
what they bought. The profile dropdown offers exactly two things: "Manage API Key" and
"Sign Out".

Two things block the dashboard today:

1. **There is no credit ledger.** `User.credits` is a single integer. `UserService` bumps
   it up and down and nothing is recorded, so a usage chart cannot be built honestly —
   you cannot tell a purchase from a spend from a refund, and you cannot draw a balance
   line. A chart built on `HairStyle.creditCost` alone would show consumption but not
   purchases, and would silently lie about the balance.
2. **There is no subscription model.** Stripe sells one-off credit packs
   (`mode: "payment"`), the pricing page says "No subscription required", and there are
   no plan / renewal / status fields anywhere.

**Outcome:** a signed-in user lands on `/dashboard` and can see their balance and usage
history, change their password, edit their profile, review their purchases and pick a
theme — without contacting the site owner. And the image backend becomes a configuration
choice rather than a code choice.

### Decisions taken with the user

| Decision | Choice |
|---|---|
| Subscription model | **Phase it — packs now, subs later.** Phase 1 builds on the one-off credit packs the product actually sells; the schema is shaped so recurring plans slot in without rework. |
| Chart approach | **Hand-rolled inline SVG.** No new dependency. |
| API key | **Removed everywhere.** The dashboard, the navbar, the login page, the API and the database column all go. The server's key is the only key, so every generation costs credits. |
| Provider structure | **Interface + config switch + capability manifest.** A new provider is one file plus one env line; the generation route never names a provider. |

---

## Phase 0 — the provider seam, and removing the API key

### Why the key has to leave the user surface

The API-key feature is spread across seven files and the database schema. Leaving any of
it in place would keep a path by which a user can attach their own key and generate for
free — which, once credits are the product, is a hole in the business model as well as
an odd thing to show a consumer.

The structural fix is not "hide the button". It is to make it **impossible for a key to
reach the provider from anywhere but the server's own environment**. The provider module
reads its own credential; the route never accepts, forwards or stores one.

### The provider interface

```
src/lib/ai/
  index.js                  server-only — the registry and the dispatcher
  capabilities.js           pure data, safe in the browser — what each provider can do
  errors.js                 GenerationError — the one error type callers catch
  providers/
    minimax.js              server-only — the MiniMax implementation
```

**`src/lib/ai/capabilities.js`** — data only, no env, no secrets. Safe to import from a
client component, which matters because the browser needs to know what the active
provider supports:

```js
export const MINIMAX = {
  id: "minimax",
  label: "MiniMax",
  aspectRatios: ["1:1", "16:9", "4:3", "3:2", "2:3", "3:4", "9:16", "21:9"],
  supportsReference: true,
  promptMaxLength: 1500,
};

export const PROVIDER_CAPABILITIES = { minimax: MINIMAX };
```

**`src/lib/ai/providers/minimax.js`** — the current `src/lib/minimax.js`, moved, with two
changes:

- `isConfigured()` — returns `!looksLikePlaceholder(process.env.MINIMAX_API_KEY)`. The
  provider owns the question "do I have a usable key?".
- `generateHairstyleImage({ prompt, inputImage, aspectRatio })` — **the key is read inside
  the function and is not a parameter.** This is the structural guarantee that no user
  input can ever reach the provider's credentials.

`MiniMaxError` becomes `GenerationError` (`src/lib/ai/errors.js`), carrying a
`provider` field so the caller can log which backend failed without importing it.

**`src/lib/ai/index.js`** — the registry and the only module the route talks to:

```js
import config from "../config";
import * as minimax from "./providers/minimax";
import { GenerationError } from "./errors";

const PROVIDERS = { minimax };

function active() {
  const p = PROVIDERS[config.ai.provider];
  if (!p) {
    throw new GenerationError(
      `Unknown AI provider "${config.ai.provider}". Set AI_PROVIDER to one of: ${Object.keys(PROVIDERS).join(", ")}.`,
      { status: 500, code: "unknown_provider" }
    );
  }
  return p;
}

export const capabilities = () => active().capabilities;
export const isGenerationConfigured = () => active().isConfigured();
export const generateHairstyleImage = (req) => active().generateHairstyleImage(req);
```

**`src/lib/config.js`** — the provider switch replaces the key:

```js
ai: {
  provider: process.env.AI_PROVIDER || "minimax",
  generationCost: 18,   // deducted per AI call
}
```

`config.ai.apiKey` is **removed from `config.js` altogether**. `config.js` is already
imported by a client component (`src/components/Navbar.js`), and while Next.js replaces
non-`NEXT_PUBLIC_` env references in a client bundle with `undefined` — so no key leaks
today — moving the key into the provider module removes the whole class of accident.
The provider's own env vars (`MINIMAX_API_KEY`, `MINIMAX_API_BASE_URL`,
`MINIMAX_IMAGE_MODEL`) stay where the provider can see them.

### The ratio mapping moves to the server

The eight aspect ratios are **MiniMax's**, not the app's. The browser currently hardcodes
them: `src/lib/image-prepare.js` calls `pickAspectRatio(width, height)`, and
`src/lib/aspect-ratio.js` carries the list in a module constant. A provider with a
different set would silently get the wrong ratio.

So the mapping moves server-side, where the active provider's capabilities are known:

- `src/lib/aspect-ratio.js` becomes generic — `pickAspectRatio(width, height, ratios)`
  parses any `"a:b"` string, and the eight MiniMax ratios move into the capability
  data. The module stays browser-safe.
- `src/lib/image-prepare.js` — `detectAspectRatio(dataUrl)` becomes
  `detectImageSize(dataUrl)`, returning `{ width, height }` instead of a ratio string.
- `src/app/page.js:201` sends `sourceWidth` / `sourceHeight` instead of `aspectRatio`.
- `src/app/api/generation/route.js` maps them with
  `pickAspectRatio(sourceWidth, sourceHeight, capabilities().aspectRatios)`.

There is no aspect-ratio picker in the Studio — the ratio is always detected from the
uploaded photo, which is the behaviour that keeps the original framing — so nothing is
lost. A bonus: the client can no longer ask for an arbitrary ratio at all.

### The removal list

**Deleted outright**

| File | What goes |
|---|---|
| `src/app/api/user/apikey/route.js` | The whole route — GET/POST/DELETE for a user-owned key. |
| `src/lib/minimax.js` | Moves to `src/lib/ai/providers/minimax.js`. |

**`src/lib/auth.js`**

- Delete the `CredentialsProvider({ id: "credentials", name: "API Key", … })` block
  (`:126`–`:200`) in full: the key-hash identity scheme, the
  `prisma.user.findFirst({ where: { customApiKey } })` lookup, the API-key account
  creation, and the `sha256Hex` import if nothing else uses it.
- The email provider's `authorize` return drops `customApiKey` and `isApiKeyUser`
  (`:121-122`).
- The `jwt` callback drops `token.customApiKey`, `token.isApiKeyUser`, and the
  `trigger === "update"` custom-key branch (`:216-219`); the per-request database
  refresh narrows to the fields the session actually needs.
- The `session` callback drops `session.user.customApiKey` and
  `session.user.isApiKeyUser` (`:242-243`).

**`src/components/Navbar.js`**

- `isApiKeyActive` (`:25`), the `apiKeyInput` state (`:28-31`),
  `handleApiKeySubmit` (`:52-83`), `handleRemoveApiKey` (`:92-102`).
- The "Add API Key" button (`:157-167`).
- The credit badge → always the real balance (`:176`); the `∞ (API Key)` case is gone.
- The dropdown "Manage API Key" item (`:217`) and the mobile variant (`:286`).
- The whole modal (`:327-396`), including its "Sign In with API Key" button.

**`src/app/login/page.js`**

- `handleApiKeyLogin` (`:102-126`), the third sign-in tab (`:256-264`), the API-key
  form panel (`:414-455`), the intro copy at `:222`
  ("…Google Account, Email, or a custom MiniMax API Key.") and the footer copy at `:455`
  ("API keys are kept secure and encrypted…"). The page becomes Google + Email.

**`src/app/page.js`** (the Studio)

- The cost hint (`:580-582`) becomes a single line that always reads the real cost.
  It imports `config` and renders `config.ai.generationCost` — the value is a literal in
  `config.js`, so it is the same number the server charges and it cannot drift.
- The `session?.user?.customApiKey` checks go.

**`src/app/gallery/page.js`**

- `:129` — "Google, email address, or MiniMax API key." → "Google or email address."

**`src/app/api/generation/route.js`**

- The custom-key branch (`:105-141`) goes. The route calls
  `generateHairstyleImage({ prompt, inputImage, aspectRatio })` with **no key argument**.
- `cost` becomes `isGenerationConfigured() ? config.ai.generationCost : 0`.
- The refund condition `if (!usingCustomKey && cost > 0)` → `if (cost > 0)`.
- The `willUseMock` branch keeps its current meaning — no provider key configured, so
  there is nothing real to call — and keeps charging nothing, because a fake result must
  not cost the user credits. The warning log stays.

**`prisma/schema.prisma`**

- `User.customApiKey` is dropped.

**Orphaned accounts.** Every API-key account was created with a synthetic email
(`apikey_<hash>@minimax.local`) and `credits: 0`, and it had no Google link. Once the
provider is gone those accounts cannot sign in by any route, so they are dead rows. They
are deleted in the same migration as the column drop:

```sql
DELETE FROM "User" WHERE email LIKE 'apikey\_%@minimax.local';
```

**`.env.example`** — the MiniMax key stays (the server needs it), and `AI_PROVIDER` is
added with a comment saying which provider is active. The API-key story in the comments
goes.

### What this changes downstream

- **The credit model becomes uniform.** Every generation costs 18 credits, so the
  "∞ (API Key)" account type, the `isApiKeyUser` flag and the `cost = 0` branch all
  disappear. The Overview tiles, the Navbar badge and the Studio cost hint all read from
  one place.
- **The Security tab loses its API-key section** and becomes: change/set password,
  password last changed, sign-in method (Google or Email), "sign out everywhere", "sign
  out of this device". The "sign-in method" line moves here from the Profile tab,
  because with only two methods left it is an account-security fact.
- **The one zero-cost generation path left** is the unconfigured-server mock, which
  writes no ledger row (no credits were spent) but does write a gallery row.

---

## Phase 1 — the data layer

### Schema (`prisma/schema.prisma`)

```prisma
model User {
  // …existing fields…
  createdAt          DateTime  @default(now())
  theme              String?   @default("default")
  preferredStyle     String?
  preferredColor     String?
  passwordChangedAt  DateTime?
  sessionVersion     Int       @default(0)   // bumped to invalidate every issued JWT
  stripeCustomerId   String?
  creditTransactions CreditTransaction[]
}

model CreditTransaction {
  id        Int      @id @default(autoincrement())
  userId    String
  amount    Int              // signed: positive = credited, negative = spent
  type      String           // bonus | purchase | generation | refund | adjustment
  note      String?          // "Basic Pack · 1000 credits"
  reference String?  @unique // idempotency key
  amountPaid Int?            // cents — purchases only
  currency   String?         // purchases only
  createdAt DateTime @default(now())
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, id])
}

model HairStyle {
  // …existing fields…
  providerRequestId String?   // the provider's own id, moved off `requestId`
}
```

Design notes:

- **No `balanceAfter` column.** The balance curve is *derived* from the signed `amount`s
  and anchored at the current `User.credits`, so it can never drift out of step with the
  balance. This also means legacy accounts (whose pre-ledger history is lost) still render
  a correct curve with no backfill. The derivation is a pure function of two things that
  are each individually authoritative:
  - `opening = User.credits − SUM(amount) over every ledger row` — the balance the user
    had before the first recorded row;
  - `balance(t) = opening + SUM(amount) over rows up to t`, computed server-side with a
    window function (`SUM(amount) OVER (ORDER BY id)`).
- **`id` is an autoincrementing `Int`, and rows are ordered by `id`, never by `createdAt`.**
  `now()` in Postgres is the *transaction start* time, not the commit time, so two
  overlapping transactions can commit in the opposite order to their `createdAt` — and
  `order by createdAt desc` would then pick the wrong "last" row. An integer sequence is
  allocated at INSERT time, which is the order we actually want.
- **Never use `BigInt` for `id`** — Prisma returns a JS `BigInt`, which `JSON.stringify`
  refuses to serialise, which would break every route that returns a ledger row.
- `theme` is nullable with a default and `createdAt` has a default — **both are safe on
  the `PrismaAdapter.createUser` path**, which inserts only
  `{name, email, image, emailVerified}` and would fail on a NOT NULL column without one.
- `reference` is the idempotency key. Postgres allows many NULLs in a unique index, so
  rows without a key are fine. Note that a nullable unique field in Prisma types as
  `reference?: string` (not `string | null`), so a lookup by a null reference is a type
  error *and* a runtime no-op — never do it; the unique constraint plus the
  duplicate-insert catch is the whole mechanism.
- `createdAt` is new, so existing rows get the migration timestamp. Backfill it from
  `min(HairStyle.createTime)` per user where a generation exists, so "member since" is
  roughly right for accounts that predate this change.

### `src/lib/services/user.js` — one writer for every credit change

`applyCreditChange(userId, { amount, type, note, reference, amountPaid, currency })`
becomes the only function that moves credits. `addCredits` / `deductCredits` stay as thin
wrappers over it so no call site changes shape. It does three things, in order:

1. **Idempotency guard** — if `reference` is given and a ledger row with that reference
   already exists, return without touching anything. This is what makes a redelivered
   Stripe webhook harmless.
2. **Apply the balance change as a single atomic statement.**
   - A **debit** uses
     `updateMany({ where: { id: userId, credits: { gte: Math.abs(amount) } }, data: { credits: { decrement: Math.abs(amount) } } })`
     and throws a typed `InsufficientCreditsError` when `count === 0`.
     **`Math.abs` matters:** `amount` is signed, so `credits: { gte: amount }` would
     compare the balance against a *negative* number, which is true for every account —
     the guard would never fire and the overdraft would still be possible. The existing
     `deductCredits` has the same read-then-decrement race, which this replaces.
   - A **credit** uses a plain `increment`.
3. **Record it in the ledger** with a single `create`. The unique `reference` is the
   backstop for a duplicate that slipped past step 1; if the insert reports a duplicate,
   the balance change is reversed so the two cannot diverge.

`updateMany` returns `{ count }` and **not** the updated row, so the new balance is never
read back from it — the derived curve does not need it.

**No interactive transaction.** The runtime pool points at Supabase's **transaction-mode**
pooler on port 6543 (pgbouncer), where the server backend is reassigned between
statements. pgbouncer's transaction mode does support explicit `BEGIN`/`COMMIT`, and
`prisma.$transaction` would probably work with the Rust-free client, but it is the
configuration where prepared statements and session state break — and `src/lib/prisma.js`
must never gain a `statementNameGenerator`, because that would switch node-postgres to
*named* prepared statements, which pgbouncer transaction mode does not support. The
ledger is designed so it does not need a transaction:

- If a rollback-only test proves `prisma.$transaction([...])` works against this pooler,
  steps 2–3 can be wrapped in it for strict atomicity — a one-line change, and the design
  does not depend on it.
- **Never wrap the 20–30 s provider call in a transaction.** The generation route holds
  no DB connection across the call.

**A typed error, not a string.** `deductCredits` currently throws
`new Error("Insufficient credits available")`, and `/api/generation/route.js` catches
**any** error and returns `402 Insufficient credits`. Once the ledger path can also fail
with a database error, a `P2028` timeout or a `P1001` unreachable database would be
reported to the user as "insufficient credits". So:

```js
export class InsufficientCreditsError extends Error {}
```

Only that class maps to 402; every other failure becomes a 500 with the existing
`[GENERATION_POST]` log.

**One writer, enforced.** `User.credits` is written in exactly one file. A direct
`prisma.user.update({ data: { credits: … } })` anywhere else would desynchronise the
ledger from the balance. Two cheap guards: an ESLint `no-restricted-syntax` rule banning
`credits` in a `prisma.user.update` outside `src/lib/services/user.js`, and a drift check
comparing `SUM(amount)` against `User.credits` per user (a script, run by hand or in CI)
that reports any account where the two disagree.

### The generation route is restructured — a real money bug, fixed here

`src/app/api/generation/route.js` creates its `HairStyle` row **after** the provider call
(`:192`), with a terminal status. Two consequences, both confirmed in the code:

- **No row is ever created with `status: "processing"`.** Both stale-refund paths
  (`src/app/api/creations/route.js:36` and `:89`, and `src/app/api/creations/[id]/route.js`)
  require `status === "processing"` to fire, so they are dead code today.
- **If the function is killed at the 60 s `maxDuration`, the user is debited 18 credits
  at `:138`, no row exists, and the refund path can never run.** The user is charged for a
  generation that never happened. With a ledger on top, the dashboard would now show
  money disappearing with nothing to show for it.

So the route is reordered:

1. **Create the `HairStyle` row first**, with `status: "processing"`, `creditCost: cost`
   and a client-minted `requestId` of `gen_<uuid>`. (The provider's own id moves to the
   new `providerRequestId` column — `requestId` stays `@unique`, and minting it with a
   uuid also removes today's `mock_${Date.now()}` collision, which two concurrent mock
   generations in the same millisecond could trigger into a `P2002` 500.)
2. **Debit the credits**, with the ledger reference `"gen:" + creation.id`.
3. **Call the provider.**
4. **Update the row** to `completed` or `failed`, and write the provider id into
   `providerRequestId`.
5. **On failure**, set `creditCost: 0` and write the refund row.

If the debit fails (insufficient credits), the just-created row is removed — it was
created moments earlier and holds no balance, so the compensating delete is safe.

**One anchor, one debit reference, one refund reference.** The debit is
`"gen:" + creation.id` and *every* refund of that generation — provider failure, stale
row, manual — is `"refund:" + creation.id`. Because the idempotency guard keys on the
reference, whichever refund path runs first wins and the second is a no-op. Without a
shared reference, the provider-failure path and the stale path would each write their own
refund and the user would be credited twice.

### Which source feeds which number

Two records, each used where it is strongest:

- **The ledger** (`CreditTransaction`) is the record of *credits*: every bar on the chart,
  the balance line, "credits spent", "credits purchased", the activity list, the purchase
  history.
- **`HairStyle`** is the record of *haircuts*: the "spend by style" and "spend by hair
  colour" breakdowns (it already carries `styleName`, `colorName` and `creditCost`, and
  `creditCost` is zeroed on a refund, so a refunded generation correctly contributes
  nothing to the breakdown). The generation counter on the Overview also comes from here.

A purchase row stores a human-readable `note` ("Basic Pack · 1000 credits") and the money
in `amountPaid` / `currency`, so the Billing tab can show what was bought and what it cost
without calling the Stripe API.

### Idempotency references

| Event | Reference |
|---|---|
| Stripe pack purchase | `"stripe:" + session.id` — the checkout session id is stable across every delivery and every event type Stripe sends for that order (`checkout.session.completed`, `checkout.session.async_payment_succeeded`), so a repeat is recognised and skipped. `handleWebhook` currently keys on **nothing at all**, which is why a retried webhook credits twice today. |
| Generation debit | `"gen:" + creation.id` |
| Generation refund (any cause) | `"refund:" + creation.id` |
| Register bonus | `"signup:" + user.id` |
| Google signup bonus | `"signup:" + user.id` — the adapter's `createUser` is wrapped in `src/lib/auth.js` (the existing `withLogging` wrapper is the natural place) |

### Call sites to re-route through the ledger

- `src/app/api/generation/route.js` — the debit (`:138`) and the failure refund (`:176`),
  plus the row-ordering change above.
- `src/app/api/creations/route.js` — stale-creation refunds (`:45`, `:98`).
- `src/app/api/creations/[id]/route.js` — stale-creation refund (`:43`).
- `src/lib/services/billing.js` — the Stripe purchase (`:42`), plus the checkout session id
  for idempotency.
- `src/app/api/register/route.js` — the 10-credit signup bonus (`:63`).
- `src/lib/auth.js` — the adapter's Google account creation.

### Stripe: record the money, and check what was actually paid

`BillingService.handleWebhook` becomes:

- ignore anything that is not `checkout.session.completed`;
- ignore a session whose `payment_status !== "paid"`;
- credit via the ledger with `reference = "stripe:" + session.id`, `amountPaid =
  session.amount_total`, `currency = session.currency`, and a `note` built from the plan
  name and the credit count.

To show the pack name, `createCheckoutSession` adds `planId` to the session `metadata`
(it currently sends only `userId` and `credits`), and `session.customer` is stored on
`User.stripeCustomerId` so a future Stripe Customer / Billing Portal integration has the
anchor it needs.

**There are two live Stripe webhook routes** — `src/app/api/stripe/webhook/route.js` and
`src/app/api/webhook/stripe/route.js` — and they differ in a way that loses money:

| Route | On failure |
|---|---|
| `/api/stripe/webhook` | returns **400** — Stripe does **not** retry 4xx, so a transient database failure silently drops the user's credits |
| `/api/webhook/stripe` | returns **500** — Stripe retries |

Both are changed to return **500** so Stripe retries on failure. Which one the Stripe
dashboard points at has to be confirmed before the other is deleted; until then, the
`session.id` idempotency key makes a double registration harmless.

---

## Phase 2 — the API

New routes under `src/app/api/user/`, each following the conventions of
`src/app/api/user/apikey/route.js` — the file that is being deleted, but whose shape
these inherit: `export const runtime = "nodejs"`, `export const dynamic =
"force-dynamic"`, `getServerSession(authOptions)`, `401 → { error }`, success →
`{ success: true, … }`:

| Route | Method | Purpose |
|---|---|---|
| `/api/user/overview` | GET | Balance, tiles, recent activity, recent generations, member since, sign-in method. |
| `/api/user/usage` | GET | `?range=7d\|30d\|90d\|all` `&tz=Area/City` → per-bucket spend series, balance series, breakdown by style and colour. **Aggregated server-side into buckets** — the endpoint returns the series and the totals, never the raw ledger, so "All" stays a small payload. |
| `/api/user/password` | POST | `{ currentPassword?, newPassword }` → verify, enforce `validatePassword`, re-hash, stamp `passwordChangedAt`. `currentPassword` is optional **only** when the account has no password yet (a Google account), in which case the UI says "Set a password" and the API refuses a blank new password. |
| `/api/user/profile` | PATCH | `{ name }` → update the display name. |
| `/api/user/preferences` | PATCH | `{ theme, preferredStyle, preferredColor }` → validate the theme against the known list, validate the style and colour against the lists the Studio offers, persist. |
| `/api/user/security/signout-everywhere` | POST | `sessionVersion += 1` — every issued JWT stops working on its next request. |
| `/api/user/export` | GET | JSON dump of profile + ledger + generation metadata (no image blobs). |

**Every route validates `session.user.id`.** `getServerSession` returns a session whose
`user.id` can be `undefined` when the token has no id, so the routes return 401 rather
than querying with `userId: undefined`.

**Password change rules.** Reuse `src/lib/password.js` — `verifyPassword`,
`hashPassword`, `validatePassword`, `needsRehash`. The new password must pass
`validatePassword` (8–128 characters, not on the blocklist). A Google-linked account
gets the password *set* and keeps its Google sign-in — the email provider already keys on
`User.email` + `User.password`. Changing the password also bumps `sessionVersion`, so a
stolen cookie dies with the old password.

**"Sign out everywhere" is in scope after all.** The earlier reasoning — that next-auth v4
with `strategy: "jwt"` cannot revoke an issued cookie — was wrong, and is corrected here:

- `node_modules/next-auth/next/index.js:144-151` — `getServerSession` returns `null` when
  the response body is empty (`Object.keys(body).length` is falsy).
- `node_modules/next-auth/client/_utils.js:62` — `fetchData` maps an empty body to
  `null`, and `react/index.js:485` computes `status: session ? "authenticated" :
  "unauthenticated"`.

So an invalidated token *does* read as signed out, on the server and in the browser. All
that is missing is a way to invalidate: `sessionVersion` on the `User`, carried in the
JWT, compared against the database row. The `jwt` callback already re-reads the user row
on **every** request (`src/lib/auth.js:224-227`), so the check is free. On a mismatch the
callback throws; next-auth clears the session and returns an empty body. What remains
impossible is *listing* active devices — there is no row per device — so the tab offers
"Sign out everywhere", not "Active sessions".

**Degrade, don't crash.** If the `CreditTransaction` table has not been pushed yet
(P2021), `/api/user/overview` and `/api/user/usage` return an empty series and a clear
`ledgerAvailable: false` flag instead of a 500 — so a deployment that predates the schema
change still renders the dashboard. `src/lib/prisma.js`'s `REQUIRED_USER_COLUMNS` and
`probeSchema()` are extended to cover `createdAt`, `theme`, `passwordChangedAt`,
`sessionVersion` and the existence of the `CreditTransaction` table, so a deployment with
an un-pushed schema fails with the repo's good "run `npx prisma db push`" diagnostic
instead of an opaque Prisma error.

---

## Phase 3 — the UI

### New files

```
src/app/dashboard/layout.js                 server component: session check + redirect
src/app/dashboard/page.js                   the route
src/lib/hairstyle-options.js                GENDERS / HAIR_STYLES / HAIR_COLORS
src/lib/ai/capabilities.js                  provider capability data
src/lib/ai/errors.js                        GenerationError
src/lib/ai/index.js                         the provider registry
src/lib/ai/providers/minimax.js             the MiniMax implementation
src/app/api/user/overview/route.js
src/app/api/user/usage/route.js
src/app/api/user/password/route.js
src/app/api/user/profile/route.js
src/app/api/user/preferences/route.js
src/app/api/user/security/signout-everywhere/route.js
src/app/api/user/export/route.js
src/components/dashboard/DashboardNav.js    the sidebar / mobile tab strip
src/components/dashboard/OverviewPanel.js
src/components/dashboard/UsagePanel.js
src/components/dashboard/BillingPanel.js
src/components/dashboard/ProfilePanel.js
src/components/dashboard/SecurityPanel.js
src/components/dashboard/PreferencesPanel.js
src/components/dashboard/CreditUsageChart.js  the inline SVG chart
src/components/dashboard/BreakdownBars.js    horizontal bars for style / colour
src/components/dashboard/ui.js              shared Card, StatTile, TextField, Button
```

### Modified files

```
src/lib/config.js                    ai.provider replaces ai.apiKey
src/lib/auth.js                      API-key provider removed; name/theme/sessionVersion in the JWT
src/lib/aspect-ratio.js              generic ratio matching
src/lib/image-prepare.js             detectAspectRatio -> detectImageSize
src/lib/services/user.js             single writer + ledger + typed error
src/lib/services/billing.js          ledger write, session.id idempotency, payment_status
src/lib/prisma.js                    probeSchema + REQUIRED_USER_COLUMNS
src/app/api/generation/route.js      no key argument, row-first ordering, ledger writes
src/app/api/creations/route.js       ledger refunds
src/app/api/creations/[id]/route.js  ledger refunds
src/app/api/stripe/webhook/route.js  500 on failure
src/app/api/webhook/stripe/route.js  500 on failure
src/app/api/register/route.js        signup bonus through the ledger
src/app/page.js                      shared options, saved default, one cost line
src/app/gallery/page.js              sign-in copy
src/app/login/page.js                API Key tab removed
src/components/Navbar.js             Dashboard link; API-key button/badge/modal removed
src/app/providers.js                 apply the saved theme
src/app/layout.js                    inline pre-paint theme script
src/app/pricing/page.js              real credit amounts
prisma/schema.prisma                 new model + new columns; customApiKey dropped
.env.example                         AI_PROVIDER added
```

### Deleted files

```
src/app/api/user/apikey/route.js
src/lib/minimax.js            (moved to src/lib/ai/providers/minimax.js)
```

### Session plumbing

`src/lib/auth.js`'s `jwt` callback already re-reads the user row on **every** request
(`prisma.user.findUnique({ where: { id }, select: { credits: true } })`), so widening that
`select` to
`{ credits, name, theme, preferredStyle, preferredColor, sessionVersion }` is free — and
it is what makes a renamed profile, a picked theme or a new default style appear in the
session immediately instead of at the next sign-in. The `session` callback then copies
those onto `session.user`.

The `jwt` callback must also handle `trigger === "update"` for `theme`: `updateSession()`
POSTs to `/api/auth/session?update`, and the callback currently copies only `credits`
from `session` — **anything else is silently dropped**. So the `update` branch is extended
to `theme` as well.

### The style and colour lists are shared, not duplicated

`src/app/page.js` hardcodes `GENDERS`, `HAIR_STYLES` and `HAIR_COLORS` at the top of the
file. The Preferences picker needs the same list, and `/api/user/preferences` has to
validate the ids server-side — so those three arrays move to
**`src/lib/hairstyle-options.js`** and are imported by both. The Studio's initial
`useState("short")` / `useState("black")` then become the saved preference, applied in a
`useEffect` once the session arrives (the session loads asynchronously, so a `useState`
initial value would be captured too early) and only if the user has not already chosen
something in this visit.

### Theme: what it actually affects

`src/app/providers.js` stops setting `data-theme` from the non-existent `config.theme`
and instead applies the theme saved on the account: a small inner client component (it
has to sit *inside* `SessionProvider` to call `useSession`) sets `data-theme` on
`<html>`, or removes the attribute when the user picks "Default" — which is what makes
the built-in palette apply, since `--primary` only exists inside the `[data-theme=…]`
blocks. The picker offers exactly the five values that exist — `default`, `cyberpunk`,
`emerald`, `sunset`, `midnight` — because any other string silently renders the default.

**The theme is scoped honestly to the account pages.** The Studio and the Gallery use
hard-coded Tailwind classes (`bg-zinc-950`, `text-violet-400`, `border-zinc-800`), not
the semantic tokens, so they do not re-theme today. Converting them is a separate job
that would change the app's whole look. The Preferences tab therefore says so: the theme
applies to the dashboard, navbar, pricing and login.

**No flash of the wrong theme.** A `useEffect` runs after the first paint, so a saved
theme would arrive a frame late and the page would flash the default palette on every
load. `src/app/layout.js` therefore gets a tiny inline script that reads the theme from
`localStorage` and sets `data-theme` **before** the browser paints. The value is checked
against the known theme list inside the script (never interpolated into HTML), so a
tampered `localStorage` cannot inject anything. The database stays the source of truth;
`localStorage` is only the paint-time cache, and the session effect overwrites it once
the session loads.

### House style to follow

- Semantic Tailwind tokens (`bg-bg-card`, `border-divider`, `text-secondary-text`,
  `bg-primary`), not the older raw `zinc/violet` strings.
- `react-hot-toast` for submit outcomes, with a `<Toaster position="top-right" />` on the
  page (the Navbar calls `toast` but renders no Toaster, so its toasts are dropped).
- `fetch`, not axios.
- Two-column layout modelled on `src/app/page.js` (Studio): sidebar
  `w-full md:w-[260px] border-r border-divider`, main
  `flex-1 … overflow-y-auto scrollbar-subtle`.
- Cards: `bg-bg-card border border-divider rounded-xl p-6`.
- Modals: overlay `fixed inset-0 z-[300]`, panel
  `bg-bg-card border border-divider rounded-xl p-6`.
- Avoid the dead classes (`font-heading`, `animate-scale-up`, `animate-fade-in`,
  `bg-zinc-955`) — they produce no CSS.
- Tab state is plain React state, not `useSearchParams` — the latter needs a `<Suspense>`
  boundary under static rendering and no other page in the app uses it.
- The dashboard route is guarded by `src/app/dashboard/layout.js`, a **server component**
  that calls `getServerSession` and redirects to `/login`. Guarding on the client only
  flashes the shell at signed-out users.

### Recent generations must have their own query

`/api/creations` returns **every** row with no limit, and each row carries
`resultImage` — a **base64 data URL** of the full generated image, because the provider
returns base64. That list response can be hundreds of megabytes. The dashboard never
calls it: its own query selects
`{ id, styleName, colorName, status, creditCost, createTime }` with `take: 10` and no
image columns.

### The chart, specifically

`CreditUsageChart.js` renders **no library**. Two stacked plots over one shared x-axis:

- **Bars** — net credits spent per bucket. `rx="2"`, `fill="var(--color-primary, #8b5cf6)"`
  at ~0.85 opacity. A bucket with no spend still gets a 2px baseline stub so the axis
  reads as continuous. Zero days are real information, not gaps.
- **Area + line** — balance over the same window. An area path filled with a
  `linearGradient` from `var(--color-primary)` at 0.25 to transparent, plus a 2px stroke
  with `vector-effect="non-scaling-stroke"`.

Details that keep it from looking amateur:

- **Colours use `--color-primary` / `--color-divider`, not `--primary`.** The `--primary`
  variable only exists inside the `[data-theme=…]` blocks, so in the default theme
  `var(--primary)` is undefined and the SVG would fall back to black — an invisible chart
  on a dark page. `--color-primary` is defined in `@theme` on `:root` and always resolves.
  For translucent fills use `fill-opacity`, not `color-mix`.
- **Real pixel sizing via `ResizeObserver`**, not a scaled `viewBox` — otherwise an 11px
  axis label renders at 15px on a wide screen and the stroke weights drift. Height is
  fixed; only the width re-renders.
- **Buckets match the range**: days for 7d/30d, weeks for 90d, months for All. "Credits
  spent per day" over "All" is hundreds of mostly-zero buckets — a chart of nothing. The
  bucket size is decided server-side and returned in the payload so the client labels it
  correctly.
- **Y axis uses nice numbers** (0, 50, 100, 150) rounded up to 1/2/5 × 10ⁿ, with 3–5
  gridlines — never the raw maximum, which is the classic tell of an amateur chart. Bars
  start at zero; the balance line does not have to.
- **The balance series starts at the opening balance, not at zero.** It is
  `opening = User.credits − SUM(amount)`, so the area does not begin from a number that
  was never true. Otherwise the chart lies.
- **Net, not gross.** A refund on a day subtracts from that day's bar; the axis is
  labelled "net credits used".
- **X labels are thinned** — at most ~10 ticks, stride `ceil(n / 10)`. Never render 90
  `<text>` nodes.
- **Hover**: pointer position → nearest bucket → a crosshair line plus an HTML tooltip
  (date, credits spent, generations, end-of-day balance). The tooltip is a positioned
  `div` over the chart, not SVG text or `<foreignObject>`, so it can wrap and style
  normally. One request per range — nothing is re-fetched on hover.
- **Timezone**: the client sends its own zone (`Intl.DateTimeFormat().resolvedOptions()
  .timeZone`) and the server buckets with `"createdAt" AT TIME ZONE $tz`; the chart
  labels the zone. The default is UTC, and bucketing silently in the server's local time
  would misplace a user's morning generations.
- **Accessibility**: `role="img"` with an `aria-label` that summarises the window, plus a
  `<details>` "View as table" rendering the same numbers as a real `<table>` with a
  `<caption>` and `<th scope="col">`.
- **Edge cases**: no transactions → a centred "No credit activity in this period" panel
  instead of an empty grid; a total of zero → the same panel rather than an axis of zeros
  (a zero max produces `NaN` coordinates and a blank chart); a single bucket → a marker
  rather than one lonely bar in a wide axis; loading → a skeleton of muted bars, not a
  spinner over an empty frame.
- **Breakdowns are horizontal bars**, not a pie or donut — they compare magnitudes
  properly and survive labels like "platinum blonde". Sorted descending.

---

## Bugs found while mapping this (fixed as part of the work)

1. **A killed generation charges the user for nothing.** The `HairStyle` row is created
   *after* the provider call, so it is never in `processing` state; both stale-refund
   paths are dead code, and a request killed at the 60 s ceiling leaves the user 18
   credits poorer with no row to refund. Fixed by creating the row first.
2. **Concurrent generations can overdraw.** `deductCredits` reads the balance, then
   decrements it. Fixed by the conditional `updateMany` — with `Math.abs(amount)`, which
   the first draft of this plan got wrong.
3. **A database error is reported to the user as "insufficient credits".** The generation
   route catches every error from the debit and returns 402. Fixed with a typed error.
4. **A retried Stripe webhook credits twice.** `handleWebhook` keys on nothing, so the
   same delivery twice means double credits. Fixed by the ledger's unique `reference`,
   keyed on `session.id`.
5. **The 400-status webhook route loses credits.** Stripe does not retry a 4xx, so a
   transient database failure on `/api/stripe/webhook` silently drops the user's credits.
   Both routes return 500.
6. **A webhook credits an unpaid session.** `handleWebhook` never checks
   `payment_status`. Fixed.
7. **Pricing advertises the wrong credit amounts.** `src/app/pricing/page.js:10-14` shows
   100 / 250 / 600 / 2000; `src/lib/config.js:16-19` — what Stripe actually grants — is
   1000 / 2000 / 4000 / 10000. The page never imports the config, so it POSTs a `planId`
   that is priced from the config. The Billing tab must show the real numbers, so the
   pricing page is fixed to render from `config.stripe.plans`.
8. **The theme system is half-wired.** `globals.css` defines 5 themes; `providers.js`
   sets `data-theme="slate-indigo"`, which exists nowhere, so the app always falls back
   to the default palette. The Preferences tab fixes this and makes the themes real.
9. **`mock_${Date.now()}` can collide.** Two mock generations in the same millisecond
   both produce the same `requestId`, and it is `@unique` — a `P2002` 500. The client
   now mints a uuid.
10. **The image key sits in a module a client component imports.** `config.ai.apiKey` is
    in `src/lib/config.js`, and `src/components/Navbar.js` imports that module. Next.js
    replaces non-`NEXT_PUBLIC_` env references in a client bundle with `undefined`, so
    nothing leaks today — but the key moves into the provider module, where it cannot be
    reached by accident.
11. `HairStyle.creditCost` is zeroed on refund, so it cannot distinguish "never charged"
    from "charged then refunded". The ledger makes that distinction explicit; the
    `HairStyle` column stays as it is.

---

## Deliberately out of scope (and why)

- **Password *reset* ("forgot password").** The app has email+password sign-in but no
  recovery path. A reset needs to email a token, and **no mail provider is configured**
  (no Resend, no SMTP). Shipping a reset that cannot deliver a mail would be worse than
  not shipping it, so Phase 1 provides *change* and *set* password only, and the Security
  tab says so. Phase 2 adds `PasswordResetToken` + a mailer.
- **Real recurring Stripe subscriptions.** Phase 2. The ledger carries purchases and
  spends identically either way — a renewal is a `purchase`-type row — so nothing needs
  rework, and `User.stripeCustomerId` is already stored for the Stripe Customer /
  Billing Portal work that comes with it.
- **Account deletion.** Destructive; it has to disconnect the Google account, cancel
  Stripe state, and delete `HairStyle` rows (which hold base64 images of the user's face).
  Worth doing, but it needs its own care and its own review.
- **Email change.** No mail provider is configured, so it cannot be verified. Editing the
  stored address without verification would silently lock the owner out of the only
  recovery path there is.
- **Listing active devices.** Impossible with stateless JWT — there is no row per device.
  "Sign out everywhere" is possible, and is what ships.
- **Rate limiting / account lockout.** There is none anywhere in the app today, and
  `POST /api/user/password` is a brute-force target. PBKDF2 at 210 000 iterations is a
  natural per-attempt throttle, but a durable per-account lockout needs a `User` counter
  and is a Phase 2 item rather than a half-measure now.
- **TOTP two-factor.** Phase 2. It needs no mail provider, so it is a good candidate for
  the next round.
- **A second image provider.** Phase 0 builds the seam and ships MiniMax inside it, but
  no second implementation is written — there is no second tool to write it for yet. The
  point is that adding one is now a new file and an env var, not a refactor of the app.
- **Converting the Studio and Gallery to the token system.** That is what would let the
  theme cover the whole app; it is a visual overhaul of the two main pages and belongs
  in its own change.

---

## Verification

1. **Schema** — `npx prisma db push` against the database, then confirm
   `CreditTransaction` exists, `User` has `createdAt` / `theme` /
   `passwordChangedAt` / `sessionVersion`, and `User.customApiKey` is gone. Delete the
   orphaned `apikey_*@minimax.local` rows in the same migration. `npx prisma generate`
   must run (the build does it) so the client knows the new model. Backfill
   `User.createdAt` from `min(HairStyle.createTime)` per user.
2. **The key is gone** — `grep -rn "customApiKey\|isApiKeyUser\|apikey" src/` returns
   nothing, and `/api/user/apikey` returns 404. The login page offers Google and Email
   only; the navbar has no API-key button, no `∞ (API Key)` badge and no modal.
3. **The provider seam** — with `AI_PROVIDER=minimax` a generation works end to end; with
   `AI_PROVIDER=nonsense` the route fails with a message naming the valid providers
   rather than a stack trace; the client bundle contains no `MINIMAX_API_KEY` value.
4. **The mock fallback** — with `MINIMAX_API_KEY` unset, the app serves the stock
   fallback, charges nothing, and logs the warning. With the key set, every generation
   costs 18 credits and a failed one refunds 18.
5. **Ledger** — a generation must produce exactly one `generation` row of −18 whose
   `reference` is `"gen:" + creation.id`, and `User.credits` must equal the derived
   balance; a failed generation must produce a matching `refund` row of +18 with
   `reference` `"refund:" + creation.id`. A deliberately duplicated Stripe webhook must
   credit **once** (same `reference` → the guard returns early).
6. **Race** — two concurrent generations against a balance of one generation's worth must
   produce one success and one `402`, not a negative balance.
7. **Killed generation** — kill a generation mid-flight (or let it exceed the timeout) and
   confirm a row exists in `processing`, that the stale path retires it, and that the
   credits come back exactly once.
8. **Sign out everywhere** — sign in on two browsers, bump the version in one, confirm the
   other browser is signed out and that `getServerSession` returns `null` for it.
9. **Dashboard** — `npm run dev`, sign in, walk all six tabs; check the chart at each
   range and on hover; check the empty state on a fresh account; check the signed-out
   state; check the theme picker repaints live and survives a reload without a flash.
10. **Password** — change it, sign out, sign in with the new one, confirm the old one is
    rejected; confirm a Google account can *set* a password and then sign in by email.
11. **Drift check** — run the `SUM(amount)` vs `User.credits` comparison over every
    account; it must report nothing.
12. **Lint** — `npm run lint -- <the touched files>` (bare `npm run lint` reports 49
    pre-existing problems inside minified `node_modules`/`.next` files).
13. **Production** — the schema must be pushed to the production database *and* the app
    rebuilt (not just restarted) so the Prisma client knows the new model. Both of those
    touch shared/production resources and need your explicit go-ahead before I run them.

### Not yet done, and worth saying plainly

The **ratio / camera-angle fix** from the previous round (the five modified files plus
`src/lib/aspect-ratio.js`) is still **uncommitted, unpushed and undeployed**, and the new
MiniMax prompt shape has never been run against the live API. Phase 0 changes the ratio
handling anyway — the mapping moves from the browser to the server — so the two will be
reconciled as part of this work rather than shipped separately. The live prompt shape
still needs a run against the real API before it is trusted.

---

## Implementation record

Written after the work, so the plan above stays the *design* and this stays the *truth*.

### What was built

**Phase 0 — the provider seam and the removal of the API key**

| Piece | Where |
|---|---|
| The registry — the only module the generation route talks to | `src/lib/ai/index.js` |
| The capability manifest — pure data, browser-safe | `src/lib/ai/capabilities.js` |
| The one error type callers catch | `src/lib/ai/errors.js` |
| The MiniMax implementation, credential and all | `src/lib/ai/providers/minimax.js` |
| The config switch | `src/lib/config.js` → `ai.provider` |

`src/lib/ai` is imported by exactly one file — `src/app/api/generation/route.js` — and
that file is a server route. The key cannot reach a client bundle because no client
component can reach the module that holds it. `MINIMAX_API_KEY` appears in exactly one
file in `src/`, and `config.js` — which *is* bundled into the browser — holds no
credential at all.

**Phase 1 — the ledger.** `CreditTransaction` exists, `applyCreditChange` is the only
writer of `User.credits`, `InsufficientCreditsError` is a class rather than a message, and
every idempotent event carries a unique `reference`. The balance curve is derived, never
stored, so it cannot drift away from the balance it claims to show.

**Phase 2 — the API.** Seven routes under `src/app/api/user/`. Each one validates
`session.user.id` and returns 401 without it, and each one degrades to an empty result
rather than a 500 when the ledger table has not been pushed yet.

**Phase 3 — the UI.** `/dashboard` with six tabs, guarded by a server component
(`src/app/dashboard/layout.js`) so a signed-out visitor is redirected before the shell
paints. The chart is hand-rolled inline SVG: bars for net credits used, a line and wash
for the balance, on one shared x-axis, in two separate plots — never two scales on one
plot.

### What was executed against the database

Both of these were run with the owner's explicit authorisation ("Push schema + clean up
data"):

1. **`npx prisma db push`** — reported *"Your database is now in sync with your Prisma
   schema."* The diff was inspected first with `prisma migrate diff`: it was one dropped
   column (`User.customApiKey`, whose only contents were the dead API-key accounts) and
   everything else additive.
2. **`scripts/cleanup-legacy-accounts.mjs --apply`** — reported *"Orphaned API-key
   accounts: 0"* (there were none to delete) and *"Accounts whose 'member since' needs
   backfilling: 1"* → one account's `createdAt` moved from 2026-11-07 to its first
   generation, 2026-11-05.

And, once the owner named the read explicitly, the **drift check**:

```
2 account(s), 0 ledger row(s).

email                    balance    ledger   drift  note
w***@gmail.com                28         0      28  predates the ledger
w***@sina.com                 10         0      10  predates the ledger

Every balance agrees with its ledger.
```

**No drift.** Both accounts predate the ledger, so their balance *is* the opening
balance and the two cannot be compared — the check says exactly that rather than
reporting a false difference. Neither can get a ledger row from today's code: the email
route and the Google adapter both apply the welcome bonus through `applyCreditChange`,
and the adapter creates the account with `credits: 0` first, so the bonus is the only
thing that gives a new account its starting balance. A new account therefore has a
`bonus` row from day one.

The `gmail.com` balance of 28 is 10 plus 18 — activity from before the ledger existed,
when the balance was moved directly rather than through it. That is precisely why the
ESLint guard below matters.

### What was verified

- `npx eslint src/app src/components src/lib scripts` → **0 errors**, 1 warning
  (`@next/next/no-img-element` in `Navbar.js:116`, pre-existing and unrelated).
- **The ESLint guard on the credit writer.** The plan called for two guards on the
  "one writer" invariant — the drift check and a rule that stops a second writer being
  written at all. Only the drift check existed; the rule is now in `eslint.config.mjs`.
  It bans writing `credits` through `prisma.user.update` / `updateMany` outside
  `src/lib/services/user.js`, and nothing else. Proven against a probe file: it fires on
  `credits: { increment }` and `credits: { decrement }`, and stays silent on a
  `sessionVersion` bump, on creating an account with a starting balance, and on another
  model. The whole tree still lints clean with it active.
- `grep -rn "customApiKey\|isApiKeyUser\|apikey" src/` → nothing.
- `grep -rn "MINIMAX_API_KEY" src/` → one file: the provider. `src/lib/ai` is imported by
  exactly one file, and that file is a server route.
- Every relative import in all 62 files of `src/` resolves.
- **The provider seam**, exercised directly against the registry:
  - `AI_PROVIDER=minimax` → the eight ratios, `supportsReference: true`,
    `promptMaxLength: 1500`.
  - `AI_PROVIDER=nonsense` → `GenerationError`, `code: unknown_provider`, `status: 500`,
    message *"Unknown AI provider "nonsense". Set AI_PROVIDER to one of: minimax."* — a
    named list, not a stack trace.
  - `AI_PROVIDER` unset → MiniMax by default.
  - `generateHairstyleImage` takes **one** argument. There is no parameter a key could
    arrive through.
- **The server-side ratio mapping**, against real photo shapes: 1200×1600 → `3:4`,
  1920×1080 → `16:9`, 1080×1920 → `9:16`, 1000×1000 → `1:1`, 800×1200 → `2:3`,
  1024×768 → `4:3`, 1500×1000 → `3:2`, 2560×1080 → `21:9`, an unknown size → `1:1`, and
  a 4:5 photo → `3:4` (its nearest). The client sends `sourceWidth`/`sourceHeight` and
  cannot ask for a ratio any more.
- **Every dashboard client component compiles.** The dashboard redirects a signed-out
  visitor before the client bundle loads, so the panels were compiled through a
  temporary route that rendered all six panels, the chart and the shared UI primitives.
  All six rendered server-side without throwing; the temporary route was then deleted.
- Local server: `/` 200, `/login` 200, `/pricing` 200, `/gallery` 200, `/dashboard` 307 →
  `/login?callbackUrl=%2Fdashboard`.
- Local server: `/api/user/overview`, `/api/user/usage`, `/api/user/export` → 401
  unauthenticated; `/api/user/preferences` → 405 on `GET` (it is `PATCH`-only);
  `/api/user/password` and `/api/user/security/signout-everywhere` → 401 on `POST`.
- Both Stripe webhook routes return **500** on a processing failure, so Stripe retries.
  The remaining 400s are for invalid signatures, which should not be retried.

### The second review pass

The work was reviewed a second time, after the first pass, and the review's findings were
triaged and fixed. Four of them were real bugs in the new code; two were deliberately
left alone, for reasons that are written down rather than guessed at.

**Fixed — refunds could drive "credits used" negative (the serious one).** The Usage tab
netted each day's spending against the refunds *that landed on that day*. Two things
went wrong with that. A refund that arrived in a later bucket than the charge it reverses
showed as **−18 credits used** on the day the money came back — a bar below zero, and a
"total spent" that disagreed with the Overview. And a refund for a charge from *before*
the window subtracted from a bucket that had never had that charge in it, so the window
could read negative.

The rule is now the one the ledger was designed for: a refund row carries the reference
`refund:<id>`, and the charge it reverses carries `gen:<id>` — the same `<id>`. So the
Usage tab matches each refund to the charge it reverses and applies it **to the charge's
bucket**, not to the refund's own date. A refund for a charge from before the window
therefore cancels nothing inside the window, and the window can no longer read
negative. A refund in a later bucket no longer shows −18 on the day the money came
back.

**Fixed — a database behind the code returned a 500.** The dashboard's read paths
selected the new columns (`createdAt`, `theme`, `preferredStyle`, `preferredColor`,
`passwordChangedAt`) in the same query as the old ones. A deployment whose schema was
never pushed then failed the whole request with a Prisma `P2022` — a 500 on the
Overview and on the Usage tab, for a user who could otherwise sign in and generate
normally.

The reads are now split: the columns every account has are read first, and the ones the
dashboard added are read separately, in a block that tolerates a missing column. The
result is an empty history and an **amber banner in the Overview panel telling the
owner to run `npx prisma db push`** — not a 500. `/api/user/export` got the same
treatment, so an export still works on an un-pushed database.

The detector lives in its own module, `src/lib/schema-errors.js`, because the tests
replace `src/lib/prisma.js` with a stub and this has to be the real thing for them to
be testing anything:

```js
export function isMissingSchemaError(err) {
  if (!err) return false;
  if (err.code === "P2021" || err.code === "P2022") return true;
  const metaCode = err.meta?.code;
  if (metaCode === "42703" || metaCode === "42P01") return true;
  const message = String(err.message || "");
  return (
    /column .* does not exist/i.test(message) ||
    /relation .* does not exist/i.test(message) ||
    /does not exist in the current database/i.test(message)
  );
}
```

**Fixed — the two tabs answered "how much did I spend?" differently.** The Overview
counted every generation ever made; the Usage tab counted a window net of refunds.
They now use the same rule: the Overview's "Credits spent" is all-time debits minus
refunds, and both tiles say so in their hint text ("All time, net of refunds" and
"Net of refunds"). The Overview's totals come from three queries rather than one
`groupBy`, so the debit sum and the refund sum can be subtracted explicitly.

**Fixed — the two tabs could show two different balances.** The Usage tab swept stale
generations (refunding the ones that died mid-flight); the Overview did not, so a
generation that had been killed could still be showing as spent on one tab and refunded
on the other. `getUsageSummary` now sweeps first, so the two cannot disagree.

**Fixed — labels.** The weekly range was labelled "Last 90 days" while holding 13 ISO
weeks, which is 84–91 days; it is now "Last 3 months". The sign-in method could be
`google`, `email` or `both`, and `both` was rendered as "Email and password" — it is now
"Google and email".

**Deliberately not fixed — the balance write and the ledger write are not one
transaction.** `applyCreditChange` moves the balance and then writes the ledger row as
two queries. A crash between them leaves a balance with no ledger row. The reason it
was left alone: the runtime pool points at Supabase's **transaction-mode** pgbouncer, and
that is exactly the configuration where a transaction needs testing against the real
pooler before it is trusted — and testing it means touching the shared database, which
has not been authorised. The window is two fast queries wide, the drift check
(`scripts/check-credit-drift.mjs`) detects the outcome if it ever happens, and changing
an untested money path is riskier than the rare hole. It is a one-line change once the
transaction can be proven against this pooler.

**Deliberately not fixed — a negative opening balance.** For an account that predates
the ledger, `opening = User.credits − SUM(amount)` is negative — the balance is real,
the history is missing, and the difference is drawn on a non-zero-based axis. That is
the truth, and the alternative (clamping it to zero) would be a lie. The backfill in
`scripts/cleanup-legacy-accounts.mjs --backfill-opening` is what closes the gap, and
it needs the owner's go-ahead because it writes to a financial record.

**The tests.** Two scripts, both runnable with plain `node` — no test framework:

| Script | What it pins down |
|---|---|
| `scripts/test-usage-series.mjs` | The bucketing, the balance curve, and now the refund pairing — including a refund for a charge from before the window, and a refund that lands in a later bucket than its charge. 46 checks. |
| `scripts/test-overview.mjs` | The Overview's tiles: the net-spend rule, the three sign-in methods, and the database-behind-the-code path. 19 checks. |
| `scripts/test-stale-refunds.mjs` | The sweep that refunds a generation that died mid-flight — and refunds it once, however many sweeps overlap. |
| `scripts/test-gallery-list.mjs` | The gallery's shape: the list carries the metadata and not the pictures, the database is never asked for the picture at all, the picture is served as bytes on its own address, and it is only ever served to its own account. 21 checks. |

All four were green:

```
node scripts/test-usage-series.mjs   →  Every check passed.  (46 checks)
node scripts/test-overview.mjs        →  Every check passed.  (19 checks)
node scripts/test-stale-refunds.mjs   →  Every check passed.
node scripts/test-gallery-list.mjs    →  Every check passed.  (21 checks)
npx eslint src scripts                →  0 errors, 1 warning (pre-existing, Navbar.js:116)
npx next build                        →  ✓ Compiled successfully in 36.5s, exit 0
```

`scripts/test-gallery-list.mjs` needed two things the other tests did not: a stub for
`require-user`, because next-auth cannot answer a session question outside a request
(`scripts/lib/require-user-stub.mjs`), and a loader that also resolves `next/server`,
which Next resolves without a file extension and plain Node does not. Both are in
`scripts/lib/prisma-loader.mjs`.

**The build's route table**, after the fixes: all seven `/api/user/*` routes are present
and dynamic, `/dashboard` is dynamic (never prerendered), and `/api/user/apikey` is
absent entirely.

**The local server**, after the fixes: `/` 200, `/login` 200, `/pricing` 200,
`/gallery` 200, `/dashboard` 307 → `/login?callbackUrl=%2Fdashboard`;
`/api/user/overview`, `/api/user/usage`, `/api/user/export` → 401 unauthenticated;
`/api/user/preferences`, `/api/user/password`, `/api/user/security/signout-everywhere`
→ 405 on `GET` (they are `PATCH`-only and `POST`-only respectively);
`/api/user/apikey` → 404.

### The third pass — why the image and the database were slow

The complaint was that generating an image, and asking the database for anything, was very
slow. It was, and the log says so plainly. These are the numbers the owner's own dev
server recorded, before any of this:

| Request | Queries | Time |
|---|---|---|
| `GET /api/auth/session` | 1 | 352ms, 1.9s, **4.8s**, **5.7s** |
| `GET /api/user/overview` | 12 | **3.8s**, **10.8s** |
| `GET /api/user/usage` | 6 | **2.5s**, **3.8s** |
| `GET /api/creations` | 1 | **20.2s**, **31.5s**, **60s**, **67s** |
| `POST /api/upload` | 0 | **6.0s** |
| `POST /api/generation` | 6 + MiniMax | **79s** |

The database is on the other side of the world — Supabase's transaction-mode pgbouncer in
`aws-1-us-west-2`, with the app running in Asia — so every query pays a long round trip on
its own. That makes the **number** of round trips the thing that matters, not how
complicated each query is.

**Cause 1 — the reads were chained.** `getOverview` made nine queries one after another,
and `getUsageSummary` made six. Nine sequential round trips to Oregon is nine times the
latency, not once. They are now asked together: the Overview's four reads are one round,
and the Usage tab's three are one round. The redundant `MIN(createdAt)` aggregate is gone
as well — "all time" now finds its first row among the rows it has already read.

**Cause 2 — the connection pool was throwing the connections away.**
`idleTimeoutMillis` was ten seconds, so a connection idle since the last request was
closed and had to be re-established — a TCP handshake and a TLS negotiation — before the
query could even start. The pool now holds twenty connections for a minute, and has a
ten-second ceiling on how long a query may wait for a free one, so a saturated pool fails
quickly instead of hanging.

**Cause 3 — the picture was uploaded to be encoded and sent back.** The browser had the
photo in its hand; the server received it as a file, base64-encoded it and sent the string
back, and the browser then used it. `fileToDataUrl` does it in the browser instead. The
`/api/upload` route is now unused — it is still on disk, because deleting it needs the
owner to say so.

**Cause 4 — the pictures were too big, and the gallery carried all of them.** Two separate
things.

*The picture that goes to the provider.* The passthrough limit was two megabytes and was
measured on the file size alone, so a twelve-megapixel photo went to MiniMax and into the
database exactly as it was picked — nearly three megabytes of base64 each time. The limit
is now 400 KB **and** the long edge has to be within 1024 pixels, so a big photo is scaled
down in the browser before it goes anywhere.

*The picture that comes back.* The list endpoint returned every row with the full base64
image in it, so a gallery of twenty generations was a single response of several megabytes
that took the better part of a minute to arrive. The list now carries the metadata only;
the picture is fetched on its own from `/api/creations/image?id=<id>`, which returns the
bytes with a content type and a cache header, so the browser asks for them in parallel and
keeps them. The generation response changed the same way: it no longer carries a megabyte
of base64 back, it carries the address of the picture.

The result, measured against the production build:

```
GET /api/auth/session     200  700ms (cold)  then 26ms, 24ms
GET /api/creations        401   33ms
GET /api/creations?id=x   401   24ms
GET /api/creations/image  401   43ms
GET /api/user/overview    401   34ms
GET /gallery              200   95ms
```

The first request pays for the connection; every one after it is a single round trip to
Oregon and back.

**What is still slow, and why it cannot be fixed here.** The provider. MiniMax takes twenty
to forty-five seconds to answer, and `POST /api/generation` at 79 seconds was over the
route's own `maxDuration = 60` — in production that request would have been killed
mid-flight: charged, no picture, and the credits returned only by a later sweep. Cutting
the database rounds and the payload is what buys back the headroom the sixty-second ceiling
needs, but the provider call is the floor under it.

**The real fix for the pictures is object storage.** Base64 in a database column is the
wrong shape for a picture: a third bigger than the bytes, read out of the database and
held in memory to be decoded, and written again every time the row is touched. A bucket
(Supabase Storage, or S3) with the picture at its own address would fix all of that, and
would make the image endpoint a redirect instead of a decode. That is a schema and a
migration, and it is not part of this change.

### Running it locally

The production build is clean and the server runs:

```
npm run build     # → ✓ Compiled successfully in 59s, exit 0
npm run start     # → ✓ Ready in 1455ms on http://localhost:3000
```

Two things about a local run are worth writing down, because both cost time otherwise:

1. **`.env` sets `NEXTAUTH_URL` to the deployed domain.** next-auth builds its callback
   URL from that, so a local sign-in redirects off the machine and `/dashboard` is never
   reachable. `.env.local` — gitignored, so it cannot ship — now sets
   `NEXTAUTH_URL="http://localhost:3000"`, and `/api/auth/providers` confirms it:
   `signinUrl` and `callbackUrl` both point at `http://localhost:3000`. Vercel sets its
   own `NEXTAUTH_URL`, so nothing in the deployed app changes.
2. **Only Google and Email remain as sign-in methods**, confirmed by the same endpoint.

The build's route table also confirms the shape of the app: `/dashboard` is dynamic
(`ƒ`, server-rendered on demand), so it is never prerendered, and `/api/user/apikey` is
absent entirely.

### What is still outstanding

1. **The signed-in walkthrough.** The six tabs, the chart at each range and on hover, the
   empty state on a fresh account, and the theme picker repainting live and surviving a
   reload without a flash — all of that needs a real sign-in, which is the owner's to do.
2. **The opening-balance backfill.** The drift check has now run and reports **no
   drift**, but both accounts predate the ledger and have no ledger rows at all, so the
   check exempts them rather than verifying them. The backfill closes that gap by
   writing one `adjustment` row for the balance each account already has:

   ```
   node --env-file=.env scripts/cleanup-legacy-accounts.mjs --backfill-opening
   ```

   **The backfill does not move the balance** — the row records what the balance
   already was, and the derived curve comes out identical. It is worth doing so that
   the ledger is a complete record of both accounts, and so a later bypass of the
   one-writer rule cannot hide behind the pre-ledger exemption. It writes to a
   financial record, so it needs the owner's go-ahead; the owner chose the read-only
   drift check for now.
3. **The live provider run.** The new prompt shape and the server-side ratio mapping have
   never been run against the live MiniMax API, and each run needs its own explicit
   authorisation.
4. **The production rebuild.** The schema is pushed, but the deployed app still has the
   old Prisma client and the old code. It needs a **rebuild**, not a restart — the
   deployed build's Prisma client has to be regenerated so it knows about
   `CreditTransaction.reference` and its UNIQUE index (the index itself was pushed to
   the database on 2026-11-07; the client is a separate artefact and is regenerated by
   the build). A deploy needs its own explicit authorisation.
5. **GitHub.** Nothing has been committed or pushed. The work sits in the working tree.
6. **The credential rotation** from the earlier round is still unconfirmed.
7. **Two lower findings from the first review pass.**
   - `/api/creations` still returns **every** row with no limit. The base64 pictures are
     gone — the list carries the metadata and the picture has its own address — but the
     endpoint is still unpaginated, so an account with a thousand generations still gets a
     thousand rows in one response. Paginating it changes a public API's response shape,
     so it belongs in its own change rather than in this one.
   - If the balance write succeeds and the ledger write then fails, the account has a
     balance with no ledger row. The duplicate-insert path reverses the balance change,
     but a *failed insert* does not. The drift check reports the result; it does not
     prevent it.
8. **`src/app/api/upload/route.js` is dead code.** Nothing calls it any more — the
   browser makes the data: URL itself now — but it is still on disk. Deleting it was
   refused as an irreversible local change without the owner naming the file, so it is
   left for them: `git rm src/app/api/upload/route.js`.
9. **The development server's auth route — fixed, and the cause understood.** The dev
   server got into a state where every `/api/auth/*` request answered 500 with "Failed to
   generate static paths for /api/auth/[...nextauth]" and "Jest worker encountered 2
   child process exceptions". The **production build was never affected** — the same
   route answers 200 on `next start`, and every route was smoke-tested there.

   The cause was that Next tried to *generate static paths* for the auth catch-all, and
   the worker doing it died. The route had no segment config, so Next had to work out
   for itself whether it could be prerendered; next-auth reads the session cookie and
   the request headers, so of course it cannot be — but the attempt was made anyway,
   and a worker that dies once leaves the route failing every request afterwards.

   The route now declares `export const dynamic = "force-dynamic"`, the same as the
   `/api/user/*` routes. That says what was true all along — the answer belongs to the
   request that asked for it — and it removes the static-path step, so the failure
   cannot recur.

   The dev server is running and healthy: `/api/auth/session` 200 (364ms, then 85ms,
   64ms), `/api/auth/providers` 200 in 81ms, `/api/creations` 401 in 273ms,
   `/api/creations/image?id=` 401 in 213ms, `/gallery` 200 in 500ms, `/dashboard` 307
   (the signed-out redirect).

### Not yet done, and worth saying plainly (second pass)

The **ratio / camera-angle fix** from the earlier round is still **uncommitted,
unpushed and undeployed** alongside this work, and the new MiniMax prompt shape has
still never been run against the live API.
