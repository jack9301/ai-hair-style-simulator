#!/usr/bin/env node
/**
 * List the most recent Checkout sessions, and say whether each one was
 * created in live mode.
 *
 *   node scripts/list-checkout-sessions.mjs
 *
 * The mode of a session is decided by the secret key that created it, and
 * `livemode` on the session says which that was. A test session is the
 * proof that the server was holding a test key at that moment — and it is
 * also the session whose webhook will never arrive, because test events
 * only go to test-mode webhook endpoints.
 *
 * Nothing is created and nothing is charged. The listing is read-only and
 * prints no customer data.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import Stripe from "stripe";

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

const env = {
  ...parseEnvFile(join(process.cwd(), ".env")),
  ...parseEnvFile(join(process.cwd(), ".env.local")),
};

const key = (env.STRIPE_SECRET_KEY || "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set in .env");
  process.exit(1);
}

const stripe = new Stripe(key, { apiVersion: "2023-10-16" });

console.log(`=== The key in .env is ${key.startsWith("sk_live_") ? "LIVE" : "TEST"} ===\n`);

console.log("=== The most recent Checkout sessions ===");
const { data } = await stripe.checkout.sessions.list({ limit: 10 });

if (!data.length) {
  console.log("  (none have ever been created)");
}

for (const session of data) {
  const mode = session.livemode ? "LIVE" : "TEST";
  console.log(
    `  ${mode}  ${session.status.padEnd(9)} ${
      session.payment_status
    }  ${new Date(session.created * 1000).toISOString()}  ${session.id}`
  );
}

const live = data.filter((s) => s.livemode).length;
console.log(
  `\n  ${live} of ${data.length} live, ${data.length - live} test.`
);
