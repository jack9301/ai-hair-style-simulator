/**
 * Add the two JSON columns the character studio stores its selections in.
 *
 *   node scripts/add-json-columns.mjs
 *
 * The same change as `npx prisma db push`, written out as SQL so it can be
 * applied, checked and re-applied safely — it is idempotent, so running it
 * twice does nothing the second time.
 *
 * Why not the CLI: `prisma db push` pushes the whole schema, and what is
 * wanted here is two specific columns. The statements below are exactly
 * what `prisma migrate diff` reports for the change — verified before this
 * script was written — so the result is the same, and the script can say
 * afterwards which columns the database actually has.
 *
 * Why the session pooler: Supabase's transaction-mode pooler (port 6543)
 * multiplexes many clients onto one server connection, and DDL needs
 * session-scoped behaviour it does not provide. The session pooler on 5432
 * gives this connection its own.
 *
 * The connection string is read from the environment and never printed.
 */

import { readFileSync } from "node:fs";
import { Client } from "pg";
import { toSessionPoolerUrl, stripSslMode } from "../src/lib/db-url.js";

/**
 * Read one variable out of an env file.
 *
 * The files are read rather than the process environment, because that is
 * where the project keeps its configuration, and the value is returned to
 * the caller instead of being printed.
 */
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

/**
 * The two columns, and the tables they belong to.
 *
 * `IF NOT EXISTS` is what makes this safe to run twice.
 */
const COLUMNS = [
  { table: "HairStyle", column: "options" },
  { table: "User", column: "preferredOptions" },
];

const client = new Client({
  connectionString: stripSslMode(toSessionPoolerUrl(url)),
  // Supabase's certificate is self-signed, so the verification that
  // `sslmode=require` used to mean ("encrypt, do not verify") has to be
  // asked for explicitly.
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
  // What the database has right now, before anything is changed.
  const before = await client.query(
    `SELECT table_name, column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (table_name, column_name) IN (${COLUMNS.map(
          ({ table, column }) => `('${table}', '${column}')`
        ).join(", ")})
      ORDER BY table_name, column_name`
  );

  console.log("Before:");
  if (before.rows.length === 0) {
    console.log("  neither column exists yet");
  } else {
    for (const row of before.rows) {
      console.log(`  ${row.table_name}.${row.column_name} ${row.data_type}`);
    }
  }

  await client.query("BEGIN");
  for (const { table, column } of COLUMNS) {
    await client.query(
      `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" JSONB`
    );
    console.log(`  applied: ${table}.${column} JSONB`);
  }
  await client.query("COMMIT");

  // What the database has afterwards — the check that matters.
  const after = await client.query(
    `SELECT table_name, column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (table_name, column_name) IN (${COLUMNS.map(
          ({ table, column }) => `('${table}', '${column}')`
        ).join(", ")})
      ORDER BY table_name, column_name`
  );

  console.log("After:");
  for (const row of after.rows) {
    console.log(`  ${row.table_name}.${row.column_name} ${row.data_type}`);
  }

  const missing = COLUMNS.filter(
    ({ table, column }) =>
      !after.rows.some(
        (row) => row.table_name === table && row.column_name === column
      )
  );

  if (missing.length > 0) {
    console.error(
      "Still missing:",
      missing.map((m) => `${m.table}.${m.column}`).join(", ")
    );
    process.exit(1);
  }

  console.log("Both columns are in place.");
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
