/**
 * Add the aspectRatio column the generation row stores its shape in.
 *
 *   node scripts/add-aspect-ratio-column.mjs
 *
 * The same shape as `add-json-columns.mjs`, for one column of a different
 * type. It is idempotent — `IF NOT EXISTS` — so running it twice does
 * nothing the second time.
 *
 * Why the session pooler: Supabase's transaction-mode pooler multiplexes
 * many clients onto one server connection, and DDL needs session-scoped
 * behaviour it does not provide. The session pooler gives this connection
 * its own.
 *
 * The connection string is read from the environment files and never
 * printed.
 */

import { readFileSync } from "node:fs";
import { Client } from "pg";
import { toSessionPoolerUrl, stripSslMode } from "../src/lib/db-url.js";

function readEnvValue(name, files) {
  for (const file of files) {
    let content;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of content.split(/\r?\n/)) {
      const match = new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`).exec(line);
      if (!match) continue;
      let value = match[1].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (value) return value;
    }
  }
  return null;
}

const url = readEnvValue("DATABASE_URL", [".env.local", ".env"]);
if (!url) {
  console.error("DATABASE_URL is not set in .env or .env.local.");
  process.exit(1);
}

const client = new Client({
  connectionString: stripSslMode(toSessionPoolerUrl(url)),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

try {
  await client.connect();
} catch (err) {
  console.error("Could not reach the database:", err.message);
  process.exit(1);
}

try {
  await client.query("BEGIN");
  await client.query(
    `ALTER TABLE "HairStyle" ADD COLUMN IF NOT EXISTS "aspectRatio" TEXT`
  );
  await client.query("COMMIT");
  console.log("  applied: HairStyle.aspectRatio TEXT");

  const { rows } = await client.query(
    `SELECT column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'HairStyle'
        AND column_name = 'aspectRatio'`
  );

  if (rows.length === 0) {
    console.error("The column is still not there.");
    process.exit(1);
  }

  console.log(`  verified: HairStyle.${rows[0].column_name} ${rows[0].data_type}`);
} catch (err) {
  try {
    await client.query("ROLLBACK");
  } catch {
    // The connection is going away anyway.
  }
  console.error("The change failed:", err.message);
  process.exit(1);
} finally {
  await client.end();
}
