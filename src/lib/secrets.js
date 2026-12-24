// Configuration checks that must work in any runtime.
//
// Kept separate from `src/lib/security.js` on purpose: that module imports
// `node:crypto`, which the Edge runtime does not support, and Next.js builds
// an Edge variant of the instrumentation hook. This file has no imports at all,
// so it is safe to use from both.

// Values that ship in `.env.example`. Any of these means "not configured yet".
const PLACEHOLDER_PATTERNS = [
  /your_/i,
  /replace[_-]?me/i,
  /changeme/i,
  /placeholder/i,
  /example/i,
  /secret_?here/i,
];

/** True when a config value is empty or still one of the shipped placeholders. */
export function looksLikePlaceholder(value) {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * The NextAuth secret signs the session cookie. A missing or placeholder value
 * means anyone can forge a session for any user, so the server refuses to serve
 * traffic until a real secret is configured.
 *
 * Throws on failure — call this at the top of anything that depends on the
 * session being trustworthy.
 */
export function assertSecureServerConfig() {
  const secret = process.env.NEXTAUTH_SECRET;
  if (looksLikePlaceholder(secret)) {
    throw new Error(
      "[security] NEXTAUTH_SECRET is missing or still set to a placeholder. " +
        "Generate one with `openssl rand -base64 32` and set it in .env (and in " +
        "your hosting provider's secret store). Refusing to continue."
    );
  }
  return secret;
}

/**
 * Which Stripe account this deployment talks to.
 *
 * The mode is encoded in the first few characters of the secret key, and it
 * is the difference between "the customer paid real money" and "the customer
 * filled in their card details and nothing happened". It is read from the
 * environment rather than from a config file so that the Edge build of the
 * instrumentation hook can see it too.
 *
 * "live"       — `sk_live_…`. Real money moves.
 * "test"       — `sk_test_…`. Stripe is in test mode; no money moves.
 * "unset"      — no key at all.
 * "placeholder"— a key that is still the shipped sample value.
 * "other"      — something is set, but it is not a Stripe secret key.
 */
export function stripeKeyMode() {
  const key = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!key) return "unset";
  if (looksLikePlaceholder(key)) return "placeholder";
  if (key.startsWith("sk_live_")) return "live";
  if (key.startsWith("sk_test_")) return "test";
  return "other";
}

/**
 * True when this deployment has a usable Stripe secret key.
 */
export function isStripeConfigured() {
  const mode = stripeKeyMode();
  return mode === "live" || mode === "test";
}

/**
 * Report a Stripe setup that will not take real money.
 *
 * These are warnings and not errors, on purpose. The rest of the site —
 * signing in, generating hairstyles — does not depend on Stripe, and a server
 * that refuses to boot because payments have not been set up yet takes the
 * whole product down over a feature the customer may not even use. The Buy
 * button says what is wrong when it is pressed.
 *
 * @returns {string[]} the problems found — empty when the setup is sane
 */
export function reportStripeConfigProblems() {
  const problems = [];
  const mode = stripeKeyMode();

  if (mode === "unset") {
    problems.push(
      "STRIPE_SECRET_KEY is not set — the Buy button cannot start a checkout."
    );
  } else if (mode === "placeholder") {
    problems.push(
      "STRIPE_SECRET_KEY is still the placeholder from .env.example — the Buy button cannot start a checkout."
    );
  } else if (mode === "other") {
    problems.push(
      "STRIPE_SECRET_KEY does not look like a Stripe secret key (expected sk_live_… or sk_test_…)."
    );
  }

  // A test key on a production deployment is the quiet failure worth
  // shouting about: the checkout looks perfect, the customer fills in their
  // card details, and no money ever moves.
  if (mode === "test" && process.env.NODE_ENV === "production") {
    problems.push(
      "STRIPE_SECRET_KEY is a TEST key in production — checkouts complete in Stripe's test mode and no real money is charged."
    );
  }

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    problems.push(
      "STRIPE_WEBHOOK_SECRET is not set — Stripe cannot prove a webhook is genuine, so purchases will never grant credits."
    );
  }

  return problems;
}
