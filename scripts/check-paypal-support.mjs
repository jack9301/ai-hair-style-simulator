#!/usr/bin/env node
/**
 * Report which payment methods this Stripe account can actually offer.
 *
 * Strictly read-only: it retrieves the account and lists the webhook
 * endpoints. It creates nothing, charges nothing, prints no key.
 *
 * The account's `capabilities` map is the answer to "what can the checkout
 * page show": a method that is not listed there was never enabled, and no
 * amount of code will make it appear.
 *
 * Usage:
 *   node scripts/check-paypal-support.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import Stripe from "stripe";

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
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
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile(join(process.cwd(), ".env"));
loadEnvFile(join(process.cwd(), ".env.local"));

const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set in .env or .env.local");
  process.exit(1);
}

console.log("=== Key ===");
console.log(`  mode: ${key.startsWith("sk_live_") ? "LIVE" : "TEST"}`);

const stripe = new Stripe(key, { apiVersion: "2023-10-16" });

const acct = await stripe.accounts.retrieve();
console.log("\n=== Account ===");
console.log(`  country:           ${acct.country ?? "—"}`);
console.log(`  default_currency:  ${acct.default_currency ?? "—"}`);
console.log(`  charges_enabled:   ${acct.charges_enabled}`);
console.log(`  payouts_enabled:   ${acct.payouts_enabled}`);

console.log("\n=== Capabilities (the methods this account may offer) ===");
// The map is capability -> status string, not capability -> { status }.
const caps = acct.capabilities ?? {};
const names = Object.keys(caps).sort();
if (!names.length) console.log("  (none reported)");
for (const name of names) {
  const status = caps[name];
  const mark = status === "active" ? "✓" : status === "pending" ? "…" : " ";
  console.log(`  ${mark} ${name.padEnd(28)} ${status}`);
}

console.log("\n=== Verdict for PayPal ===");
const paypal = caps.paypal_payments;
if (!paypal) {
  console.log("  ✖ No `paypal_payments` capability — PayPal is not enabled here.");
  console.log(
    "    Stripe offers PayPal through Checkout only to businesses based in\n" +
      "    the EU (except Hungary), Liechtenstein, Norway, the UK and\n" +
      "    Switzerland, and only a PayPal Business account from those same\n" +
      "    places can be connected to it. This account is in\n" +
      `    "${acct.country}", so it is outside that list and the Dashboard will\n` +
      "    refuse to switch PayPal on.\n" +
      "    A PayPal Business account in Hong Kong works — it just cannot be\n" +
      "    reached through Stripe."
  );
} else if (paypal === "active") {
  console.log("  ✅ PayPal is ACTIVE on this account.");
  console.log(
    "    It will appear on the checkout page automatically, because the\n" +
      "    checkout no longer restricts the methods to a hardcoded list."
  );
} else {
  console.log(`  ⚠ PayPal is ${paypal.toUpperCase()} on this account.`);
  console.log(
    "    It must reach `active` before it can be offered. If it is\n" +
      "    `pending`, Stripe is waiting on information — the dashboard's\n" +
      "    payment-methods page says what is missing."
  );
}

console.log("\n=== Webhook endpoints ===");
try {
  const { data } = await stripe.webhookEndpoints.list({ limit: 20 });
  if (!data.length) console.log("  (none registered)");
  for (const ep of data) {
    console.log(
      `  - ${ep.url}\n      status=${ep.status}  livemode=${ep.livemode}\n      events=${ep.enabled_events.join(", ")}`
    );
  }
} catch (err) {
  console.error(`  ✖ Could not list webhook endpoints: ${err.message}`);
}
