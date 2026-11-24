/**
 * Test the Overview tab: the tiles, and what happens on a database that
 * predates the dashboard.
 *
 * Two things are worth pinning down here.
 *
 * The first is the rule behind "credits spent". The Overview and the Usage
 * tab are two panels of one dashboard, and they used to answer "how many
 * credits did I spend?" differently — one of them counted every generation
 * ever made, the other counted a window net of refunds. They have to agree.
 *
 * The second is the deployment whose database has not been pushed yet. It
 * still signs in, and its dashboard still has to render: an empty history
 * and a banner, not a 500.
 *
 *   node scripts/test-overview.mjs
 */

import { register } from "node:module";
import { setPrismaHandler } from "./lib/prisma-stub.mjs";

register("./lib/prisma-loader.mjs", import.meta.url);

const { getOverview } = await import("../src/lib/services/usage.js");

/* ── The harness ───────────────────────────────────────────────────────── */

let failures = 0;

function check(label, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  if (!same) failures += 1;
  console.log(
    `  ${same ? "pass" : "FAIL"}  ${label}` +
      (same
        ? ""
        : `\n        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`)
  );
}

/**
 * The error the database raises for a column that is not there.
 *
 * Prisma has moved this code around between versions, so the tests use the
 * one thing every version agrees on: the message.
 */
function missingColumnError() {
  const err = new Error(
    'Invalid `prisma.user.findUnique()` invocation: Column `User.theme` does not exist'
  );
  err.code = "P2022";
  return err;
}

/**
 * The account, as the stub sees it.
 *
 * `missingColumns` names the columns the database is missing, so the test
 * can ask for a deployment that is behind the code.
 */
function stubFor({
  credits,
  name = "Jo",
  email = "jo@example.com",
  password = "pbkdf2-sha256$210000$abc$def",
  createdAt = "2026-10-01T00:00:00.000Z",
  googleAccounts = 0,
  ledger = [],
  generations = [],
  missingColumns = [],
}) {
  const rows = ledger.map((row, index) => ({
    id: index + 1,
    amount: row.amount,
    type: row.type,
    note: row.note ?? null,
    reference: row.reference ?? null,
    amountPaid: row.amountPaid ?? null,
    currency: row.currency ?? null,
    createdAt: new Date(row.createdAt),
  }));

  const byType = new Map();
  for (const row of rows) {
    byType.set(row.type, (byType.get(row.type) || 0) + row.amount);
  }

  setPrismaHandler({
    "user.findUnique": async ({ select }) => {
      // The dashboard asks for the columns every account has and the ones
      // it added in the same query — and falls back to the smaller read
      // when the database is too old to have the newer ones.
      if (select.createdAt) {
        if (missingColumns.length > 0) throw missingColumnError();
        return {
          id: "u1",
          email,
          name,
          image: null,
          credits,
          createdAt: new Date(createdAt),
          password,
          passwordChangedAt: new Date("2026-11-01T00:00:00.000Z"),
          theme: "default",
          preferredStyle: null,
          preferredColor: null,
        };
      }
      return { id: "u1", email, name, image: null, credits };
    },

    "account.count": async () => googleAccounts,

    "creditTransaction.groupBy": async () =>
      [...byType.entries()].map(([type, amount]) => ({
        type,
        _sum: { amount },
      })),

    "creditTransaction.aggregate": async ({ where }) => {
      const matching = rows.filter((row) => {
        if (where.amount?.lt !== undefined && !(row.amount < where.amount.lt)) {
          return false;
        }
        if (where.type !== undefined && row.type !== where.type) return false;
        return true;
      });
      return {
        _sum: { amount: matching.reduce((sum, row) => sum + row.amount, 0) },
      };
    },

    "creditTransaction.findMany": async ({ where }) => {
      const matching = rows.filter((row) => {
        if (where.type !== undefined && row.type !== where.type) return false;
        return true;
      });
      const take = where.take ?? matching.length;
      return matching.slice(-take).reverse();
    },

    "hairStyle.count": async () => generations.length,

    "hairStyle.findMany": async ({ where }) => {
      // The sweep for stuck generations asks a different question from the
      // list of recent ones.
      if (!where.createTime?.gte) return [];
      return generations.map((row, index) => ({
        id: index + 1,
        styleName: row.styleName || "Bob",
        colorName: row.colorName || "Black",
        status: row.status || "completed",
        creditCost: row.creditCost ?? 0,
        createTime: new Date(row.createTime),
      }));
    },
  });
}

/* ── The cases ─────────────────────────────────────────────────────────── */

const LEDGER = [
  {
    amount: 10,
    type: "bonus",
    note: "Welcome bonus",
    reference: "signup:u1",
    createdAt: "2026-10-01T09:00:00.000Z",
  },
  {
    amount: 1000,
    type: "purchase",
    note: "Basic Pack · 1000 credits",
    reference: "stripe:cs_1",
    amountPaid: 900,
    currency: "usd",
    createdAt: "2026-11-01T09:00:00.000Z",
  },
  {
    amount: -18,
    type: "generation",
    note: "Bob · Black",
    reference: "gen:1",
    createdAt: "2026-11-05T09:00:00.000Z",
  },
  {
    amount: -18,
    type: "generation",
    note: "Long · Brown",
    reference: "gen:2",
    createdAt: "2026-11-06T09:00:00.000Z",
  },
  {
    amount: 18,
    type: "refund",
    note: "Generation failed — credits returned",
    reference: "refund:2",
    createdAt: "2026-11-06T09:05:00.000Z",
  },
];

console.log("The Overview counts what was spent, net of what came back");
{
  // 10 bonus + 1000 bought − 18 − 18 + 18 refunded = 992.
  stubFor({ credits: 992, ledger: LEDGER, googleAccounts: 1 });

  const overview = await getOverview("u1");

  check("the balance is the balance", overview.credits, 992);
  check("credits spent, net of the refund", overview.totals.spent, 18);
  check("credits bought", overview.totals.purchased, 1000);
  check("credits refunded", overview.totals.refunds, 18);
  check("the welcome bonus", overview.totals.bonus, 10);
  check("the account has a Google login and a password", overview.signInMethod, "both");
  check("the account has a password", overview.hasPassword, true);
  check("the schema is complete", overview.schemaComplete, true);
  check("the member since date is read", overview.memberSince instanceof Date, true);
}

console.log("\nAn email-only account says so");
{
  stubFor({ credits: 992, ledger: LEDGER, googleAccounts: 0 });

  const overview = await getOverview("u1");

  check("the sign-in method", overview.signInMethod, "email");
}

console.log("\nA Google-only account says so");
{
  stubFor({
    credits: 992,
    ledger: LEDGER,
    googleAccounts: 1,
    password: null,
  });

  const overview = await getOverview("u1");

  check("the sign-in method", overview.signInMethod, "google");
  check("the account has no password", overview.hasPassword, false);
}

console.log("\nA database that predates the dashboard still renders");
{
  stubFor({
    credits: 992,
    ledger: LEDGER,
    missingColumns: ["createdAt", "theme"],
  });

  const overview = await getOverview("u1");

  check("the balance is still read", overview.credits, 992);
  check("the name is still read", overview.name, "Jo");
  check("the ledger is still read", overview.totals.spent, 18);
  check("the missing columns are reported", overview.schemaComplete, false);
  check("the member since date is empty", overview.memberSince, null);
}

console.log("");
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log("Every check passed.");
}
