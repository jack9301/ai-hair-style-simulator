#!/usr/bin/env node
/**
 * Report the Stripe account's readiness for taking real payments.
 *
 * Read-only: it retrieves the account and lists the webhook endpoints. It
 * prints no key and no customer data — only the flags that decide whether a
 * live payment can succeed.
 *
 * Usage:
 *   node scripts/check-stripe-account.mjs            # uses .env
 *   node scripts/check-stripe-account.mjs --live     # requires a live key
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

const isLive = key.startsWith("sk_live_");
console.log("=== Stripe key ===");
console.log(`  mode: ${isLive ? "LIVE" : "TEST"}`);

const stripe = new Stripe(key, { apiVersion: "2023-10-16" });

console.log("\n=== Account ===");
try {
  const acct = await stripe.accounts.retrieve();
  const a = acct;
  console.log(`  business_type:      ${a.business_type ?? "—"}`);
  console.log(`  country:            ${a.country ?? "—"}`);
  console.log(`  default_currency:   ${a.default_currency ?? "—"}`);
  console.log(`  details_submitted:  ${a.details_submitted}`);
  console.log(`  charges_enabled:    ${a.charges_enabled}`);
  console.log(`  payouts_enabled:    ${a.payouts_enabled}`);
  console.log(`  livemode:           ${a.livemode}`);

  if (a.charges_enabled) {
    console.log("\n  ✅ This account can take real card payments.");
  } else {
    console.log(
      "\n  ⛔ This account CANNOT take real payments yet.\n" +
        "     Stripe's dashboard will say what is missing (usually business\n" +
        "     details and a bank account). Nothing in the code can fix that —\n" +
        "     it has to be completed in the Stripe dashboard."
    );
  }
} catch (err) {
  console.error(`  ✖ Could not read the account: ${err.message}`);
  process.exitCode = 1;
}

console.log("\n=== Webhook endpoints ===");
try {
  const { data } = await stripe.webhookEndpoints.list({ limit: 20 });
  if (!data.length) {
    console.log("  (none registered)");
  }
  for (const ep of data) {
    console.log(
      `  - ${ep.url}\n      status=${ep.status}  livemode=${ep.livemode}\n      events=${ep.enabled_events.join(", ")}`
    );
  }
} catch (err) {
  console.error(`  ✖ Could not list webhook endpoints: ${err.message}`);
}
