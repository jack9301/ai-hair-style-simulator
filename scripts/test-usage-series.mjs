/**
 * Test the dashboard's usage series — the bucketed spend and balance curve.
 *
 * This is the arithmetic that draws the Usage tab, and it is the part of the
 * dashboard with no visible surface of its own: a wrong number here is a
 * chart that looks perfectly plausible and says something false. So it is
 * tested directly.
 *
 * The service reads the database, and this test must not touch the database
 * at all — so the Prisma module is swapped for a stub through a module
 * loader, and the rows the stub returns are the ones each case describes.
 * The code under test is the real, unmodified `getUsageSummary`.
 *
 *   node scripts/test-usage-series.mjs
 *
 * It prints one line per case and exits non-zero if any of them fail.
 */

import { register } from "node:module";
import { setPrismaHandler } from "./lib/prisma-stub.mjs";

register("./lib/prisma-loader.mjs", import.meta.url);

const { getUsageSummary } = await import("../src/lib/services/usage.js");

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
 * Build the stub's answers from a plain description of an account.
 *
 * The filters the real Prisma applies — the date bounds in particular — are
 * applied here too, because the service relies on them: it asks the database
 * for the rows in the window and then buckets what comes back.
 */
function stubFor({ credits, createdAt, ledger = [], generations = [] }) {
  const rows = ledger.map((row, index) => ({
    id: index + 1,
    amount: row.amount,
    type: row.type,
    reference: row.reference ?? null,
    createdAt: new Date(row.createdAt),
  }));

  const makes = generations.map((row, index) => ({
    id: index + 1,
    styleName: row.styleName || "Bob",
    colorName: row.colorName || "Black",
    status: row.status || "completed",
    creditCost: row.creditCost ?? 0,
    createTime: new Date(row.createTime),
  }));

  setPrismaHandler({
    "user.findUnique": async () => ({
      credits,
      createdAt: new Date(createdAt),
    }),

    "creditTransaction.findMany": async ({ where }) => {
      // Two shapes: the rows in the window, and the charges a refund
      // reverses — which may be outside the window.
      if (where.reference?.in) {
        const wanted = new Set(where.reference.in);
        return rows.filter((row) => wanted.has(row.reference));
      }
      // "All time" asks for every row, so there is no lower bound.
      const { gte, lt } = where.createdAt;
      return rows
        .filter(
          (row) =>
            (gte === undefined || row.createdAt >= gte) && row.createdAt < lt
        )
        .sort((a, b) => a.id - b.id);
    },

    "hairStyle.findMany": async ({ where }) => {
      // The sweep for stuck generations asks for the ones that are still
      // processing and are older than the timeout. There are none here.
      if (!where.createTime?.gte) return [];
      const { gte, lte } = where.createTime;
      return makes.filter(
        (row) => row.createTime >= gte && row.createTime <= lte
      );
    },
  });
}

/* ── The cases ─────────────────────────────────────────────────────────── */

const NOW = "2026-11-09T12:00:00.000Z";

console.log(`Clock: ${NOW}\n`);

console.log("A purchase older than the window must not move the curve");
{
  // 1,000 credits bought on 1 November, one hairstyle on the 8th.
  // The balance is 982.
  stubFor({
    credits: 982,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-01T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-11-08T09:00:00.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("seven daily buckets", usage.series.length, 7);
  check(
    "the curve starts on the balance the window opened with",
    usage.series[0].balance,
    1000
  );
  check(
    "the curve ends on the live balance",
    usage.series[usage.series.length - 1].balance,
    982
  );
  check("the live balance is reported", usage.balance, 982);
  check("the opening balance is reported", usage.openingBalance, 1000);
  check("credits used in the window", usage.totals.netSpent, 18);
  check(
    "a purchase outside the window is not counted as added",
    usage.totals.added,
    0
  );
}

console.log("\nAll time covers the whole history");
{
  stubFor({
    credits: 982,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-01T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-11-08T09:00:00.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "all",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("one monthly bucket", usage.series.length, 1);
  check(
    "the curve ends on the live balance",
    usage.series[usage.series.length - 1].balance,
    982
  );
  check(
    "the curve opens on the balance before the first row",
    usage.series[0].balance,
    982
  );
  check("credits added over all time", usage.totals.added, 1000);
  check("credits used over all time", usage.totals.netSpent, 18);
}

console.log("\nA refunded generation costs nothing");
{
  stubFor({
    credits: 1000,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-01T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-11-08T09:00:00.000Z",
      },
      {
        amount: 18,
        type: "refund",
        reference: "refund:1",
        createdAt: "2026-11-08T09:00:05.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("credits used net of the refund", usage.totals.netSpent, 0);
  check("credits refunded", usage.totals.refunded, 18);
  check("a refund is not an addition", usage.totals.added, 0);
  check(
    "the curve ends on the live balance",
    usage.series[usage.series.length - 1].balance,
    1000
  );
  check(
    "the curve is flat across the refunded day",
    usage.series[usage.series.length - 1].balance,
    usage.series[0].balance
  );
}

console.log("\nA refund for a charge from before the window");
{
  // The generation was charged on 25 October and refunded this morning.
  // The seven-day view never showed the charge, so the refund has nothing
  // to cancel inside the window — and the window must not read as −18
  // credits used.
  stubFor({
    credits: 1000,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-10-20T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-10-25T09:00:00.000Z",
      },
      {
        amount: 18,
        type: "refund",
        reference: "refund:1",
        createdAt: "2026-11-09T09:00:00.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("credits used is not negative", usage.totals.netSpent, 0);
  check("the refund is still counted as a refund", usage.totals.refunded, 18);
  check(
    "no bucket reads as negative",
    usage.series.filter((point) => point.netSpent < 0).length,
    0
  );
  check(
    "the curve ends on the live balance",
    usage.series[usage.series.length - 1].balance,
    usage.balance
  );
  check(
    "the balance rose by the refund",
    usage.series[usage.series.length - 1].balance -
      usage.series[0].balance,
    18
  );
}

console.log("\nA refund that lands in a later bucket than its charge");
{
  // Charged at 23:59 on the 7th, refunded at 00:01 on the 8th. The two are
  // in different days, and the two days must not show −18 between them.
  stubFor({
    credits: 982,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-01T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-11-07T23:59:00.000Z",
      },
      {
        amount: 18,
        type: "refund",
        reference: "refund:1",
        createdAt: "2026-11-08T00:01:00.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("credits used across the window", usage.totals.netSpent, 0);
  check(
    "no bucket reads as negative",
    usage.series.filter((point) => point.netSpent < 0).length,
    0
  );

  const charged = usage.series.find((point) => point.key === "2026-11-07");
  const refunded = usage.series.find((point) => point.key === "2026-11-08");

  check("the day of the charge shows the credits taken", charged.spent, 18);
  check("the day of the charge shows nothing used", charged.netSpent, 0);
  check("the day of the refund shows the money coming back", refunded.refunded, 18);
  check("the day of the refund shows nothing used", refunded.netSpent, 0);
}

console.log("\nAn account from before the ledger still has a balance");
{
  stubFor({
    credits: 28,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("seven daily buckets", usage.series.length, 7);
  check(
    "the balance is flat at the live balance",
    usage.series.map((point) => point.balance),
    [28, 28, 28, 28, 28, 28, 28]
  );
  check("credits used", usage.totals.netSpent, 0);

  const all = await getUsageSummary("u1", {
    range: "all",
    timeZone: "UTC",
    now: new Date(NOW),
  });
  check("all time has nothing to draw", all.series.length, 0);
  check("but still reports the balance", all.balance, 28);
}

console.log("\nThe window's own arithmetic holds together");
{
  stubFor({
    credits: 1182,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-05T09:00:00.000Z" },
      {
        amount: -18,
        type: "generation",
        reference: "gen:1",
        createdAt: "2026-11-06T09:00:00.000Z",
      },
      {
        amount: -18,
        type: "generation",
        reference: "gen:2",
        createdAt: "2026-11-07T09:00:00.000Z",
      },
      {
        amount: 18,
        type: "refund",
        reference: "refund:2",
        createdAt: "2026-11-07T09:00:05.000Z",
      },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "30d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  const first = usage.series[0];
  const last = usage.series[usage.series.length - 1];

  check(
    "added less used is the change in the balance",
    usage.totals.added - usage.totals.netSpent,
    last.balance - first.balance
  );
  check("the curve ends on the live balance", last.balance, usage.balance);
  check(
    "the buckets add up to the window's net",
    usage.series.reduce((sum, point) => sum + point.net, 0),
    last.balance - first.balance
  );
}

console.log("\nThe buckets follow the user's own calendar");
{
  // 03:00 UTC on the 8th is 22:00 on the 7th in New York, so the two must
  // not land in the same bucket.
  stubFor({
    credits: 982,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-11-01T09:00:00.000Z" },
      { amount: -18, type: "generation", createdAt: "2026-11-08T03:00:00.000Z" },
    ],
  });

  const utc = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });
  const newYork = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "America/New_York",
    now: new Date(NOW),
  });

  const utcBucket = utc.series.findIndex((point) => point.net === -18);
  const nyBucket = newYork.series.findIndex((point) => point.net === -18);

  check("UTC puts the row on the 8th", utc.series[utcBucket].key, "2026-11-08");
  check("New York puts it on the 7th", newYork.series[nyBucket].key, "2026-11-07");
  check("the zone is reported back", newYork.timeZone, "America/New_York");
  check(
    "an unknown zone falls back to UTC",
    (
      await getUsageSummary("u1", {
        range: "7d",
        timeZone: "Mars/Olympus",
        now: new Date(NOW),
      })
    ).timeZone,
    "UTC"
  );
}

console.log("\nA range with no activity at all");
{
  stubFor({
    credits: 500,
    createdAt: "2026-10-01T00:00:00.000Z",
    ledger: [
      { amount: 1000, type: "purchase", createdAt: "2026-10-02T09:00:00.000Z" },
    ],
  });

  const usage = await getUsageSummary("u1", {
    range: "7d",
    timeZone: "UTC",
    now: new Date(NOW),
  });

  check("the window is still seven buckets", usage.series.length, 7);
  check("nothing was used", usage.totals.netSpent, 0);
  check("no entries", usage.totals.entries, 0);
  check(
    "the curve is flat on the live balance",
    usage.series.map((point) => point.balance),
    [500, 500, 500, 500, 500, 500, 500]
  );
}

console.log("");
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log("Every check passed.");
}
