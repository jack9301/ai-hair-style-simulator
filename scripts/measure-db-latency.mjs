/**
 * How long does a query actually take?
 *
 * The dashboard and the generation route are slow, and the question is
 * whether the database is slow or the app is slow to ask it. This measures
 * the two separately:
 *
 *   - the round trip for a query that does nothing (`SELECT 1`), on a
 *     connection that is already open;
 *   - the round trip for the queries the app really makes;
 *   - what it costs to open a connection in the first place.
 *
 * The first number is the one that matters. Every query the app makes is a
 * separate trip to the database, and a chain of them is a chain of round
 * trips — so the app's own latency is roughly "the round trip" multiplied by
 * "the number of queries in a row", plus whatever the query itself costs.
 *
 * Read-only. It runs SELECTs and nothing else.
 *
 *   node --env-file=.env scripts/measure-db-latency.mjs
 */

import { Pool } from "pg";
import { stripSslMode } from "../src/lib/db-url.js";

const connectionString = process.env.DATABASE_URL
  ? stripSslMode(process.env.DATABASE_URL)
  : undefined;

if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: 4,
  idleTimeoutMillis: 30_000,
});

function ms(startedAt) {
  return `${(performance.now() - startedAt).toFixed(0)}ms`;
}

async function time(label, fn) {
  const startedAt = performance.now();
  const result = await fn();
  console.log(`  ${label.padEnd(46)} ${ms(startedAt)}`);
  return result;
}

console.log("Opening a connection");
const connectedAt = performance.now();
const client = await pool.connect();
console.log(`  ${"connect (TLS handshake included)".padEnd(46)} ${ms(connectedAt)}`);

console.log("\nA query that does nothing, on a warm connection");
await time("SELECT 1 (1st)", () => client.query("SELECT 1"));
await time("SELECT 1 (2nd)", () => client.query("SELECT 1"));
await time("SELECT 1 (3rd)", () => client.query("SELECT 1"));

console.log("\nThe queries the app really makes");
const user = await time(
  "User lookup (the session refresh)",
  () => client.query('SELECT "id", "credits", "name" FROM "User" LIMIT 1')
);
const userId = user.rows[0]?.id;
if (userId) {
  await time(
    "User lookup by id (the session refresh)",
    () =>
      client.query(
        'SELECT "id", "credits", "name", "theme", "preferredStyle", "preferredColor", "sessionVersion" FROM "User" WHERE "id" = $1',
        [userId]
      )
  );
  await time(
    "Ledger aggregate (the Overview totals)",
    () =>
      client.query(
        'SELECT SUM("amount") AS "_sum$amount", "type" FROM "CreditTransaction" WHERE "userId" = $1 GROUP BY "type"',
        [userId]
      )
  );
  await time(
    "Generations (the gallery list)",
    () =>
      client.query(
        'SELECT "id", "styleName", "colorName", "status", "creditCost", "createTime" FROM "HairStyle" WHERE "userId" = $1 ORDER BY "createTime" DESC LIMIT 6',
        [userId]
      )
  );
  await time(
    "Row count (the table sizes)",
    () => client.query('SELECT (SELECT COUNT(*) FROM "HairStyle") AS h, (SELECT COUNT(*) FROM "CreditTransaction") AS c')
  );
}

console.log("\nTen queries at once (what a parallel round costs)");
const parallelStartedAt = performance.now();
await Promise.all(
  Array.from({ length: 10 }, () => client.query("SELECT 1"))
);
console.log(`  ${"10 x SELECT 1 on one connection".padEnd(46)} ${ms(parallelStartedAt)}`);

const parallelPoolStartedAt = performance.now();
await Promise.all(
  Array.from({ length: 10 }, (_, i) =>
    pool.query(`SELECT ${i} AS n`)
  )
);
console.log(`  ${"10 x SELECT 1 on ten connections".padEnd(46)} ${ms(parallelPoolStartedAt)}`);

client.release();
await pool.end();
console.log("");
