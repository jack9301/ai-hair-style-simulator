#!/usr/bin/env node
/**
 * Report the Stripe configuration *mode* without ever printing a secret.
 *
 * For each Stripe variable it prints only:
 *   - whether it is set
 *   - the key's mode prefix (test / live / none)
 *   - the length of the value
 *
 * The live/test distinction is the whole point of the report, and it is
 * encoded in the first few characters of the key — so that prefix is printed
 * and everything after it is dropped on the floor.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const FILES = [".env", ".env.local"];
const VARS = [
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

function parse(file) {
  const out = {};
  if (!existsSync(file)) return out;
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
    out[key] = value;
  }
  return out;
}

function modeOf(value) {
  if (!value) return "unset";
  if (value.startsWith("sk_test_") || value.startsWith("pk_test_")) return "test";
  if (value.startsWith("sk_live_") || value.startsWith("pk_live_")) return "live";
  if (value.startsWith("whsec_")) return "webhook-secret";
  if (value.includes("placeholder")) return "placeholder";
  return "unknown";
}

for (const file of FILES) {
  const full = join(ROOT, file);
  const env = parse(full);
  if (!existsSync(full)) {
    console.log(`\n${file}: (missing)`);
    continue;
  }
  console.log(`\n${file}:`);
  for (const name of VARS) {
    const value = env[name];
    const mode = modeOf(value);
    if (!value) {
      console.log(`  ${name.padEnd(34)} not set`);
    } else {
      console.log(
        `  ${name.padEnd(34)} set  mode=${mode.padEnd(15)} length=${value.length}`
      );
    }
  }
}
