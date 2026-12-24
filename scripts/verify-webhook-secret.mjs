#!/usr/bin/env node
/**
 * Check that the webhook secret in `.env` is one Stripe would accept.
 *
 *   node scripts/verify-webhook-secret.mjs
 *
 * It signs a payload with the secret and verifies it the way the webhook
 * route does. That proves the secret is well-formed, that it is the one in
 * the file rather than a stray prefix, and that the verification code path
 * works — the three ways a secret can be wrong without looking wrong.
 *
 * It cannot prove the secret belongs to *this* endpoint: Stripe does not
 * give the secret back once it has been issued. Only a real delivery can
 * prove that, and the way to see one is to buy a pack.
 *
 * The secret is never printed.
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

const secret = (env.STRIPE_WEBHOOK_SECRET || "").trim();
const key = (env.STRIPE_SECRET_KEY || "").trim();

if (!secret) {
  console.error("STRIPE_WEBHOOK_SECRET is not set in .env");
  process.exit(1);
}

// The shape is the first thing to check, and the thing a copy-paste of the
// wrong line gets wrong.
if (!/^whsec_[A-Za-z0-9]+$/.test(secret)) {
  console.error(
    "❌ STRIPE_WEBHOOK_SECRET does not look like a Stripe signing secret.\n" +
      "   It should be `whsec_` followed by letters and digits, and nothing else."
  );
  process.exit(1);
}
console.log("✅ the secret has the shape of a Stripe signing secret");

if (!/^sk_(live|test)_[A-Za-z0-9]+$/.test(key)) {
  console.error("❌ STRIPE_SECRET_KEY does not look like a Stripe secret key.");
  process.exit(1);
}
console.log(
  `✅ the secret key is a ${key.startsWith("sk_live_") ? "LIVE" : "test"} key`
);

const stripe = new Stripe(key, { apiVersion: "2023-10-16" });

const payload = JSON.stringify({
  id: "evt_verify",
  type: "checkout.session.completed",
  created: Math.floor(Date.now() / 1000),
  data: { object: { id: "cs_verify" } },
});

const signature = stripe.webhooks.generateTestHeaderString({
  payload,
  secret,
});

try {
  const event = stripe.webhooks.constructEvent(payload, signature, secret);
  console.log(`✅ the secret verifies a payload (event type: ${event.type})`);
} catch (err) {
  console.error(`❌ the secret did not verify: ${err.message}`);
  process.exit(1);
}

// A payload signed with a *different* secret must not verify. If it does,
// the check above was not really testing anything.
const wrongSignature = stripe.webhooks.generateTestHeaderString({
  payload,
  secret: `whsec_${"0".repeat(secret.length - 6)}`,
});

try {
  stripe.webhooks.constructEvent(payload, wrongSignature, secret);
  console.error("❌ a payload signed with the wrong secret was accepted.");
  process.exit(1);
} catch {
  console.log("✅ a payload signed with the wrong secret is rejected");
}

console.log(
  "\nThe secret is good. Whether it belongs to the registered endpoint is\n" +
    "answered by a real delivery: buy a pack and watch the credit appear."
);
