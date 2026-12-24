/**
 * Run the app's own schema probe against the database this machine is
 * pointed at.
 *
 *   node scripts/check-live-schema.mjs
 *
 * The app checks its schema on every cold start and logs the answer. This
 * runs that same check on demand, so the answer can be had without waiting
 * for a server to boot — and it uses the app's own Prisma client, so it
 * connects exactly the way the app does.
 *
 * The connection string is read from the environment and never printed.
 */

import { config as loadDotenv } from "dotenv";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

for (const file of [".env", ".env.local"]) {
  const path = join(process.cwd(), file);
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const { probeSchema } = await import("../src/lib/prisma.js");

const result = await probeSchema();

console.log("\n=== The result ===");
if (result.ok) {
  console.log("  ✅ the database has every column the app needs.");
} else {
  console.log(`  ❌ ${result.reason}`);
  if (result.missing) {
    console.log(`     missing: ${result.missing.join(", ")}`);
  }
}

// The Stripe path depends on two columns in particular, and the probe only
// reports on the ones it was told about — so they are asked about by name.
const { prisma } = await import("../src/lib/prisma.js");
try {
  const columns = await prisma.$queryRaw`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'User'
  `;
  const names = columns.map((c) => c.column_name);
  for (const column of ["stripeCustomerId", "credits", "email"]) {
    console.log(
      `  ${names.includes(column) ? "✅" : "❌"} User.${column}`
    );
  }
} catch (err) {
  console.error(`  Could not read the columns: ${err?.message}`);
}

await prisma.$disconnect();
process.exit(0);
