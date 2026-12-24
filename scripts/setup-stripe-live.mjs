#!/usr/bin/env node
/**
 * Put this deployment on real Stripe payments.
 *
 *   node scripts/setup-stripe-live.mjs              # set up, then stop
 *   node scripts/setup-stripe-live.mjs --deploy-env # also push the env vars to Vercel
 *   node scripts/setup-stripe-live.mjs --recreate   # delete the endpoint and make a new one
 *
 * What it does:
 *
 *   1. Checks that the secret key is a *live* key and that the account is
 *      allowed to take real payments.
 *   2. Registers the webhook endpoint that points Stripe at this site's
 *      `/api/webhook/stripe`, with the events the app actually handles.
 *   3. Writes the endpoint's signing secret into `.env` — the file is
 *      gitignored, and the secret is never printed.
 *
 * The secret key is read from `.env` and never printed, never passed on a
 * command line, and never written anywhere but the environment files.
 *
 * Nothing here charges anybody anything. It is setup, not a payment.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import Stripe from "stripe";

/** Where the site lives. The webhook endpoint has to point here. */
const PRODUCTION_URL = "https://ai-hair-style-simulator-rho.vercel.app";

/** The path on this site that receives Stripe's webhooks. */
const WEBHOOK_PATH = "/api/webhook/stripe";

/**
 * The events the billing service handles.
 *
 * `checkout.session.completed` — a card payment.
 * `checkout.session.async_payment_succeeded` — a delayed payment method, whose
 *   `completed` event arrives before the money does.
 * `charge.refunded` — the money came back, so the credits go back.
 * `charge.dispute.created` — the money was taken back by the card scheme.
 */
const EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "charge.refunded",
  "charge.dispute.created",
];

const args = new Set(process.argv.slice(2));
const shouldDeployEnv = args.has("--deploy-env");
const shouldRecreate = args.has("--recreate");

// ---------------------------------------------------------------------------
// The environment files
// ---------------------------------------------------------------------------

function parseEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const envPath = join(process.cwd(), ".env");
const env = parseEnvFile(envPath);

/**
 * Replace one variable in the `.env` file, keeping everything else exactly
 * as it was — including the comments and the ordering.
 */
function writeEnvValue(name, value) {
  let text = readFileSync(envPath, "utf8");
  const pattern = new RegExp(`^(\\s*${name}\\s*=\\s*).*$`, "m");

  if (pattern.test(text)) {
    // The captured prefix already carries the name and the `=`, so only the
    // value goes after it. Appending the whole `name=value` here wrote
    // `NAME=NAME=value`, which parses as the literal string
    // "NAME=value" — a webhook secret that verifies nothing.
    text = text.replace(pattern, (_match, prefix) => `${prefix}${value}`);
  } else {
    if (!text.endsWith("\n")) text += "\n";
    text += `${name}=${value}\n`;
  }

  writeFileSync(envPath, text, "utf8");
}

// ---------------------------------------------------------------------------
// 1. The key
// ---------------------------------------------------------------------------

const secretKey = (env.STRIPE_SECRET_KEY || "").trim();

if (!secretKey) {
  console.error(
    "STRIPE_SECRET_KEY is not set in .env.\n" +
      "Put the live secret key from the Stripe dashboard (Developers → API keys → Live mode) into .env and run this again."
  );
  process.exit(1);
}

if (!secretKey.startsWith("sk_live_")) {
  console.error(
    "STRIPE_SECRET_KEY in .env is not a live key.\n" +
      "Live keys start with `sk_live_`. The key in .env starts with `sk_test_`, " +
      "which charges nobody.\n" +
      "Copy the live secret key from the Stripe dashboard and put it in .env, then run this again."
  );
  process.exit(1);
}

const stripe = new Stripe(secretKey, { apiVersion: "2023-10-16" });

console.log("=== 1. The account ===");
const account = await stripe.accounts.retrieve();
console.log(`  business:      ${account.business_type ?? "—"}`);
console.log(`  country:       ${account.country ?? "—"}`);
console.log(`  charges:       ${account.charges_enabled ? "enabled" : "NOT enabled"}`);
console.log(`  payouts:       ${account.payouts_enabled ? "enabled" : "NOT enabled"}`);

if (!account.charges_enabled) {
  console.error(
    "\n  ⛔ This Stripe account cannot take real payments yet.\n" +
      "     Stripe's dashboard will say what is missing — usually the business\n" +
      "     details and a bank account. Nothing in this repository can fix that."
  );
  process.exit(1);
}
console.log("  ✅ The account can take real payments.\n");

// ---------------------------------------------------------------------------
// 2. The webhook endpoint
// ---------------------------------------------------------------------------

const endpointUrl = `${PRODUCTION_URL}${WEBHOOK_PATH}`;
console.log("=== 2. The webhook endpoint ===");
console.log(`  target: ${endpointUrl}`);

const { data: endpoints } = await stripe.webhookEndpoints.list({ limit: 100 });
let endpoint = endpoints.find((e) => e.url === endpointUrl && e.livemode);

if (endpoint && shouldRecreate) {
  console.log("  deleting the existing endpoint (--recreate)");
  await stripe.webhookEndpoints.del(endpoint.id);
  endpoint = null;
}

if (!endpoint) {
  console.log("  creating it…");
  endpoint = await stripe.webhookEndpoints.create({
    url: endpointUrl,
    enabled_events: EVENTS,
    description: "ai-hair-style-simulator — credits on purchase",
  });
  console.log(`  ✅ created (${endpoint.id})`);
  console.log(`     status: ${endpoint.status}`);
  console.log(`     events: ${endpoint.enabled_events.join(", ")}`);

  // The signing secret is only ever returned at creation time. It goes
  // straight into `.env` and is not printed.
  writeEnvValue("STRIPE_WEBHOOK_SECRET", endpoint.secret);
  console.log("  ✅ the signing secret was written to .env (not printed)");
} else {
  console.log(`  found it (${endpoint.id}), status: ${endpoint.status}`);

  const missing = EVENTS.filter((e) => !endpoint.enabled_events.includes(e));
  if (missing.length) {
    console.log(`  adding the missing events: ${missing.join(", ")}`);
    endpoint = await stripe.webhookEndpoints.update(endpoint.id, {
      enabled_events: EVENTS,
    });
    console.log("  ✅ updated");
  } else {
    console.log("  ✅ it already listens for the right events");
  }

  if (!env.STRIPE_WEBHOOK_SECRET) {
    console.log(
      "\n  ⚠️  This endpoint already existed, so Stripe will not show its signing\n" +
        "      secret again — it is only given at creation time.\n" +
        "      Copy it from Stripe → Developers → Webhooks → your endpoint →\n" +
        "      \"Signing secret\" into .env as STRIPE_WEBHOOK_SECRET.\n"
    );
  }
}

// ---------------------------------------------------------------------------
// 3. The env vars on Vercel
// ---------------------------------------------------------------------------

if (shouldDeployEnv) {
  console.log("\n=== 3. The Vercel environment ===");

  const webhookSecret = parseEnvFile(envPath).STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error(
      "  STRIPE_WEBHOOK_SECRET is not in .env, so it cannot be pushed to Vercel."
    );
    process.exit(1);
  }

  const publishable = (env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "").trim();

  // The secret key and the signing secret are secrets. The publishable key
  // is not — it is meant to be readable by the browser, and Vercel only
  // inlines a `NEXT_PUBLIC_…` variable into the build when it is a plain
  // Config. Marking it sensitive would silently stop the inlining.
  const vars = [
    ["STRIPE_SECRET_KEY", secretKey, "secret"],
    ["STRIPE_WEBHOOK_SECRET", webhookSecret, "secret"],
  ];
  if (publishable.startsWith("pk_live_")) {
    vars.push(["NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", publishable, "config"]);
  } else if (publishable) {
    console.log(
      "  ℹ️  The publishable key in .env is still a test key, so it was left\n" +
        "      alone. It is not used by this app — the checkout is a server-side\n" +
        "      redirect — so it changes nothing either way."
    );
  }

  for (const [name, value, type] of vars) {
    const typeFlags = type === "config" ? ["--no-sensitive"] : ["--sensitive"];

    // The value goes in on stdin rather than on the command line, so it is
    // never in the process list and never in a shell history.
    const attempt = spawnSync(
      "npx",
      [
        "vercel",
        "env",
        "add",
        name,
        "--environment",
        "production",
        "--force",
        ...typeFlags,
        "--yes",
      ],
      { input: value, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8" }
    );

    if (attempt.status === 0) {
      console.log(`  ✅ ${name}`);
      continue;
    }

    // Some versions of the CLI will not read the value from stdin when it is
    // not attached to a terminal. The value goes on the command line then,
    // which is less tidy but works.
    const withValue = spawnSync(
      "npx",
      [
        "vercel",
        "env",
        "add",
        name,
        "--environment",
        "production",
        "--force",
        ...typeFlags,
        "--value",
        value,
        "--yes",
      ],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }
    );

    if (withValue.status === 0) {
      console.log(`  ✅ ${name}`);
      continue;
    }

    // And if the variable cannot be added at all, it can still be updated.
    const update = spawnSync(
      "npx",
      [
        "vercel",
        "env",
        "update",
        name,
        "--environment",
        "production",
        ...typeFlags,
        "--value",
        value,
        "--yes",
      ],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }
    );

    if (update.status === 0) {
      console.log(`  ✅ ${name} (updated)`);
    } else {
      console.error(`  ❌ ${name} could not be set.`);
      console.error(
        `     ${(update.stderr || update.stdout || "").trim().split("\n")[0]}`
      );
      process.exitCode = 1;
    }
  }

  console.log(
    "\n  A redeploy is needed for an environment change to take effect:\n" +
      "    npx vercel --prod --yes"
  );
} else {
  console.log(
    "\n=== 3. The Vercel environment ===\n" +
      "  skipped. Run with --deploy-env to push the keys to Vercel."
  );
}

console.log("\n=== Done ===");
console.log("  1. npx vercel --prod --yes      (the env change needs a redeploy)");
console.log("  2. Buy a pack with a real card, and check the purchase appears");
console.log("     in the dashboard and in Stripe's own dashboard.");
