/**
 * Check that the two JSON columns are readable through the same driver the
 * running app uses.
 *
 *   node scripts/verify-json-columns.mjs            # read-only, session pooler
 *   node scripts/verify-json-columns.mjs --app      # read-only, as the app connects
 *   node scripts/verify-json-columns.mjs --write    # also round-trip a value
 *
 * The read check is deliberately narrow: it selects the columns with a filter
 * that matches no row (`WHERE false`), so the planner resolves them without
 * anybody's data being read.
 *
 * The write check touches a real row, so it is opt-in: it writes a probe
 * value and puts the row back exactly as it found it.
 *
 * `--app` connects the way the running application does — the transaction
 * pooler, URL untouched — rather than the session pooler the DDL needs.
 * Both reach the same database, but the app's path is the one that has to
 * work, so it is worth checking directly.
 *
 * The connection string is read from the environment and never printed.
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

// The app connects through the transaction pooler with the URL untouched;
// the DDL work needs the session pooler. `--app` selects the app's path.
const asTheAppConnects = process.argv.includes("--app");

const client = new Client({
  connectionString: stripSslMode(
    asTheAppConnects ? url : toSessionPoolerUrl(url)
  ),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

await client.connect();

let failures = 0;
function check(label, ok, detail = "") {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "pass" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}

try {
  // Read: the planner resolves both columns, no rows are returned.
  const read = await client.query(
    `SELECT "options" FROM "HairStyle" WHERE false`
  );
  check("HairStyle.options is readable", read.rows.length === 0);

  const readUser = await client.query(
    `SELECT "preferredOptions" FROM "User" WHERE false`
  );
  check("User.preferredOptions is readable", readUser.rows.length === 0);

  // Write: round-trip a value through a row, putting back what was there.
  // This touches a real row, so it only runs when asked for.
  if (!process.argv.includes("--write")) {
    console.log("  (write check skipped — pass --write to include it)");
  } else {
    const row = await client.query(
      `SELECT "id", "options" FROM "HairStyle" ORDER BY "createTime" DESC LIMIT 1`
    );

    if (row.rows.length === 0) {
      console.log("  (no creation rows to write through — read checks only)");
    } else {
      const { id, options } = row.rows[0];
      const probe = { __probe__: true, at: new Date().toISOString() };
      await client.query(
        `UPDATE "HairStyle" SET "options" = $1::jsonb WHERE "id" = $2`,
        [JSON.stringify(probe), id]
      );
      const back = await client.query(
        `SELECT "options" FROM "HairStyle" WHERE "id" = $1`,
        [id]
      );
      const written = back.rows[0]?.options;
      check(
        "HairStyle.options accepts a JSON value",
        written?.__probe__ === true,
        "written and read back"
      );

      // Put it back exactly as it was — null stays null, anything else goes
      // back as it was.
      await client.query(
        `UPDATE "HairStyle" SET "options" = $1::jsonb WHERE "id" = $2`,
        [options === null ? null : JSON.stringify(options), id]
      );
      const restored = await client.query(
        `SELECT "options" FROM "HairStyle" WHERE "id" = $1`,
        [id]
      );
      check(
        "the row was put back as it was",
        JSON.stringify(restored.rows[0]?.options) === JSON.stringify(options)
      );
    }
  }
} catch (err) {
  failures += 1;
  console.error("  FAIL  the check itself failed:", err.message);
} finally {
  await client.end();
}

if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("The columns work.");
