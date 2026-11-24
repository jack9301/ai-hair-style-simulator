import { prisma } from "../prisma";
import { isMissingSchemaError } from "../schema-errors";
import { CREDIT_TYPES } from "./user";
import { retireStaleCreations } from "./creations";
import {
  civilDate,
  bucketKey,
  bucketStart,
  bucketLabel,
  bucketFullLabel,
  addDays,
  startOfWeek,
  isValidTimeZone,
  instantOfCivilMidnight,
} from "../time-buckets";

/**
 * The ranges the usage chart can show.
 *
 * The bucket size follows the range on purpose: "credits per day" over all
 * time is hundreds of mostly-empty buckets, which is a chart of nothing. A
 * week reads better over a quarter, and a month reads better over a year.
 *
 * The 90-day range is drawn in whole weeks, which is thirteen of them — so
 * it covers somewhere between 84 and 91 days, and it is called three months
 * rather than a number of days it does not actually hit.
 */
export const RANGES = {
  "7d": { id: "7d", label: "Last 7 days", unit: "day", buckets: 7 },
  "30d": { id: "30d", label: "Last 30 days", unit: "day", buckets: 30 },
  "90d": { id: "90d", label: "Last 3 months", unit: "week", buckets: 13 },
  all: { id: "all", label: "All time", unit: "month", buckets: null },
};

export const RANGE_IDS = Object.keys(RANGES);

/** The word the axis label uses for a bucket. */
export function unitLabel(unit) {
  if (unit === "week") return "week";
  if (unit === "month") return "month";
  return "day";
}

/**
 * The bucket keys a range covers, oldest first.
 *
 * The spine is always continuous — a day with no activity still gets a
 * bucket, because a gap in the axis is a lie about the period. The only
 * exception is "all time" with nothing in the ledger, where there is
 * nothing to describe.
 */
function buildSpine(unit, count, today, firstSeenCivil) {
  const keys = [];

  if (unit === "day") {
    for (let i = count - 1; i >= 0; i -= 1) {
      keys.push(bucketKey(addDays(today, -i), "day"));
    }
    return keys;
  }

  if (unit === "week") {
    const thisWeek = startOfWeek(today);
    for (let i = count - 1; i >= 0; i -= 1) {
      keys.push(bucketKey(addDays(thisWeek, -7 * i), "week"));
    }
    return keys;
  }

  // All time, by month.
  if (!firstSeenCivil) return keys;

  let cursor = { year: firstSeenCivil.year, month: firstSeenCivil.month };
  const end = { year: today.year, month: today.month };

  // A hard ceiling, so a clock that has somehow jumped into the future
  // cannot make this loop forever.
  for (let guard = 0; guard < 600; guard += 1) {
    keys.push(bucketKey(cursor, "month"));
    if (cursor.year === end.year && cursor.month === end.month) break;
    cursor =
      cursor.month === 12
        ? { year: cursor.year + 1, month: 1 }
        : { year: cursor.year, month: cursor.month + 1 };
  }

  return keys;
}

/**
 * The reference of the charge a refund reverses.
 *
 * The two are named after the same generation — `gen:<id>` for the charge
 * and `refund:<id>` for the money coming back — so the pairing is a naming
 * convention rather than a join, and it still works when the charge is
 * outside the window being shown.
 */
function chargeReferenceFor(refundReference) {
  if (typeof refundReference !== "string") return null;
  if (!refundReference.startsWith("refund:")) return null;
  return `gen:${refundReference.slice("refund:".length)}`;
}

/**
 * The charges that the refunds in the window reverse.
 *
 * Most of them are in the window as well, and come back with the ledger
 * rows. The ones that are not have to be asked for separately: a charge
 * from before the window is exactly the case where a refund has nothing
 * inside the window to cancel, and getting that wrong is what made "credits
 * used" read as a negative number.
 */
async function loadCharges(userId, ledger) {
  const charges = new Map();

  for (const row of ledger) {
    if (typeof row.reference === "string" && row.reference.startsWith("gen:")) {
      charges.set(row.reference, row);
    }
  }

  const missing = [];
  for (const row of ledger) {
    if (row.type !== CREDIT_TYPES.REFUND) continue;
    const reference = chargeReferenceFor(row.reference);
    if (reference && !charges.has(reference)) missing.push(reference);
  }

  if (missing.length === 0) return charges;

  try {
    const rows = await prisma.creditTransaction.findMany({
      where: { userId, reference: { in: [...new Set(missing)] } },
      select: { amount: true, type: true, reference: true, createdAt: true },
    });
    for (const row of rows) charges.set(row.reference, row);
  } catch (err) {
    if (!isMissingSchemaError(err)) throw err;
  }

  return charges;
}

/**
 * The earliest instant any of these rows was recorded.
 *
 * "All time" starts at the first row there is. The rows are ordered by id
 * and not by their timestamp — two rows can commit in the opposite order to
 * the times they carry — so the earliest one is found by looking at all of
 * them rather than by taking the first.
 */
function earliestRow(rows) {
  let earliest = null;
  for (const row of rows) {
    if (!row.createdAt) continue;
    const at = new Date(row.createdAt);
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}

/**
 * Read a user's credit usage, bucketed by the calendar in their own timezone.
 *
 * Two records are read and each is used where it is strongest:
 *
 * - the **ledger** is the record of credits. Every purchase, spend and
 *   refund is here, and the balance curve is derived from it.
 * - the **generations** are the record of haircuts. They carry the style and
 *   the colour, which the ledger knows nothing about.
 *
 * The balance curve is anchored at the live balance rather than stored: the
 * opening balance is `User.credits` minus everything the ledger records, and
 * every point on the curve is that opening plus the rows up to that point.
 * It therefore cannot drift away from the balance it claims to show.
 *
 * `now` is a parameter so the series can be tested against a fixed clock.
 */
export async function getUsageSummary(
  userId,
  { range = "30d", timeZone = "UTC", now = new Date() } = {}
) {
  const rangeId = RANGES[range] ? range : "30d";
  const { unit, buckets: bucketCount } = RANGES[rangeId];
  const zone = isValidTimeZone(timeZone) ? timeZone : "UTC";

  // A generation that was killed mid-flight has to give its credits back
  // before the balance is read, or the two tabs of the dashboard could show
  // two different balances for the same account.
  //
  // A sweep that fails is a problem, but it is not a reason to fail the
  // chart: the numbers below are still worth showing, and the sweep will
  // run again the next time.
  try {
    await retireStaleCreations(userId);
  } catch (err) {
    console.warn("[usage] could not retire stale generations:", err?.message);
  }

  let ledgerAvailable = true;
  let generationsAvailable = true;
  let ledger = [];
  let generations = [];
  let firstLedgerAt = null;
  let user = null;

  const today = civilDate(now, zone);

  // The window.
  //
  // A day or a week is decided by the calendar, so it is known before a
  // single query runs. "All time" starts at the first row of the ledger,
  // which is not known until the ledger has been read — and it wants every
  // row anyway, so the first row is found among the rows themselves.
  const allTime = unit === "month";
  const fixedStart = allTime
    ? null
    : unit === "day"
      ? instantOfCivilMidnight(addDays(today, -(bucketCount - 1)), zone)
      : instantOfCivilMidnight(
          addDays(startOfWeek(today), -7 * (bucketCount - 1)),
          zone
        );

  /**
   * The ledger rows in the window.
   *
   * `from` is null for "all time", which means every row.
   */
  const readLedger = async (from) => {
    try {
      return await prisma.creditTransaction.findMany({
        where:
          from === null
            ? { userId, createdAt: { lt: now } }
            : { userId, createdAt: { gte: from, lt: now } },
        select: {
          id: true,
          amount: true,
          type: true,
          reference: true,
          createdAt: true,
        },
        orderBy: { id: "asc" },
      });
    } catch (err) {
      // The ledger table has not been pushed to this database yet. The
      // dashboard still has to render — it just has nothing to draw.
      if (!isMissingSchemaError(err)) throw err;
      ledgerAvailable = false;
      return [];
    }
  };

  /**
   * The generations in the window — the record of haircuts rather than of
   * credits.
   */
  const readGenerations = async (from) => {
    try {
      return await prisma.hairStyle.findMany({
        where: { userId, createTime: { gte: from, lte: now } },
        select: {
          createTime: true,
          status: true,
          creditCost: true,
          styleName: true,
          colorName: true,
        },
        orderBy: { createTime: "asc" },
      });
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      generationsAvailable = false;
      return [];
    }
  };

  // Only the balance is read here. The account's `createdAt` is a column
  // the dashboard added, and a deployment whose database predates it still
  // has to draw a chart.
  const readBalance = () =>
    prisma.user.findUnique({
      where: { id: userId },
      select: { credits: true },
    });

  if (allTime) {
    // Two rounds. The ledger and the balance do not depend on each other;
    // the generations cannot be asked for until the ledger has said where
    // the history begins.
    const [balance, rows] = await Promise.all([
      readBalance(),
      readLedger(null),
    ]);
    user = balance;
    ledger = rows;
    firstLedgerAt = earliestRow(ledger);
    generations = await readGenerations(firstLedgerAt || new Date(0));
  } else {
    // One round. The three reads do not depend on each other, and each one
    // on its own costs a full trip to the database — which, to a pooler on
    // another continent, is most of what the page costs.
    const [balance, rows, made] = await Promise.all([
      readBalance(),
      readLedger(fixedStart),
      readGenerations(fixedStart),
    ]);
    user = balance;
    ledger = rows;
    generations = made;
  }

  if (!user) return null;

  const firstSeenCivil = firstLedgerAt ? civilDate(firstLedgerAt, zone) : null;
  const spine = buildSpine(unit, bucketCount, today, firstSeenCivil);
  const spineSet = new Set(spine);

  const buckets = new Map();
  for (const key of spine) {
    buckets.set(key, {
      key,
      net: 0,
      spent: 0,
      added: 0,
      refunded: 0,
      entries: 0,
      generations: 0,
      purchases: 0,
      refunds: 0,
    });
  }

  for (const row of ledger) {
    const key = bucketKey(civilDate(row.createdAt, zone), unit);
    // A row the spine does not cover is outside the window. The query is
    // bounded by the window, so this only happens if a row sorts into a
    // bucket the spine skipped — and it is not part of the curve.
    if (!spineSet.has(key)) continue;

    const bucket = buckets.get(key);
    bucket.net += row.amount;
    bucket.entries += 1;
    if (row.amount < 0) {
      bucket.spent += -row.amount;
    } else if (row.type !== CREDIT_TYPES.REFUND) {
      // A refund is money coming *back*, not money added — counting it as an
      // addition would double-count a generation that failed. The identity
      // the balance keeps is "added − spent + refunded = the change in the
      // balance", and each of those three has to be the figure it claims.
      bucket.added += row.amount;
    }
    if (row.type === CREDIT_TYPES.PURCHASE) bucket.purchases += 1;
    if (row.type === CREDIT_TYPES.REFUND) {
      bucket.refunds += 1;
      // The money came back on this day. That is a fact about the balance,
      // so it belongs to this bucket. What the refund *cancels* is worked
      // out below, against the charge it reverses.
      bucket.refunded += row.amount;
    }
  }

  // ── Refunds, matched to the charges they reverse ──────────────────────
  //
  // A refund is money coming back, and it belongs to the charge it reverses
  // — not to the day it happens to arrive. A generation charged on Monday
  // and refunded on Tuesday used no credits across the two days; netting
  // the refund against the day it landed in would make Tuesday read as
  // −18 credits used, and a charge from *before* the window whose refund
  // falls inside it would make the whole window read as negative.
  //
  // So each refund is applied to the bucket the charge is in, and only
  // when that bucket is one this window covers. A refund for a charge from
  // before the window is still counted as a refund — the money really did
  // come back inside the window — but it cannot cancel a charge the window
  // never showed.
  const charges = await loadCharges(userId, ledger);
  const refundsAgainst = new Map();

  for (const row of ledger) {
    if (row.type !== CREDIT_TYPES.REFUND) continue;
    const chargeReference = chargeReferenceFor(row.reference);
    if (!chargeReference) continue;
    const charge = charges.get(chargeReference);
    if (!charge || charge.amount >= 0) continue;

    const chargeKey = bucketKey(civilDate(charge.createdAt, zone), unit);
    if (!spineSet.has(chargeKey)) continue;

    refundsAgainst.set(
      chargeKey,
      (refundsAgainst.get(chargeKey) || 0) + row.amount
    );
  }

  const byStyle = new Map();
  const byColor = new Map();

  for (const row of generations) {
    const key = bucketKey(civilDate(row.createTime, zone), unit);
    if (!spineSet.has(key)) continue;

    if (row.status === "completed") {
      const bucket = buckets.get(key);
      if (bucket) bucket.generations += 1;
    }

    // A refunded generation has its cost zeroed, so it contributes nothing
    // here — which is exactly right.
    const cost = row.creditCost || 0;
    if (cost <= 0) continue;

    const style = byStyle.get(row.styleName) || {
      name: row.styleName,
      credits: 0,
      count: 0,
    };
    style.credits += cost;
    style.count += 1;
    byStyle.set(row.styleName, style);

    const color = byColor.get(row.colorName) || {
      name: row.colorName,
      credits: 0,
      count: 0,
    };
    color.credits += cost;
    color.count += 1;
    byColor.set(row.colorName, color);
  }

  // ── The series ─────────────────────────────────────────────────────────
  //
  // The balance is *anchored*, not accumulated from the beginning of time.
  //
  // The balance now is known — it is `User.credits` — and the window's
  // movements are known, so the balance the window opened with is what is
  // left once the window's movements are taken back out. Accumulating from
  // the first ledger row instead would leave the curve ending somewhere
  // other than the balance the account actually has: on a seven-day view of
  // an account whose last purchase was a month ago, the curve would start
  // from the balance before the *whole* history and end far below the real
  // one, which is a chart of a number that does not exist.
  const windowNet = spine.reduce(
    (sum, key) => sum + (buckets.get(key)?.net || 0),
    0
  );
  const openingBalance = user.credits - windowNet;
  let balance = openingBalance;
  const series = spine.map((key) => {
    const bucket = buckets.get(key);
    balance += bucket.net;
    // The credits actually consumed: what was taken in this bucket, less
    // what was given back for the charges taken in this bucket. A
    // generation that failed costs nothing, because its refund cancels the
    // charge out — and a refund that belongs to a charge from outside the
    // window cancels nothing here, so it cannot make the figure negative.
    //
    // The floor is a last resort: a refund cannot be larger than the
    // charge it reverses, so the pairing above already keeps this at or
    // above zero. It is there so that a figure that describes consumption
    // can never be shown as a negative one.
    const netSpent = Math.max(
      0,
      bucket.spent - (refundsAgainst.get(key) || 0)
    );
    return {
      key,
      label: bucketLabel(key, unit),
      fullLabel: bucketFullLabel(key, unit),
      start: bucketStart(key, unit),
      net: bucket.net,
      spent: bucket.spent,
      added: bucket.added,
      refunded: bucket.refunded,
      netSpent,
      entries: bucket.entries,
      generations: bucket.generations,
      purchases: bucket.purchases,
      refunds: bucket.refunds,
      balance,
    };
  });

  const totals = series.reduce(
    (acc, bucket) => ({
      spent: acc.spent + bucket.spent,
      netSpent: acc.netSpent + bucket.netSpent,
      added: acc.added + bucket.added,
      refunded: acc.refunded + bucket.refunded,
      net: acc.net + bucket.net,
      generations: acc.generations + bucket.generations,
      entries: acc.entries + bucket.entries,
    }),
    { spent: 0, netSpent: 0, added: 0, refunded: 0, net: 0, generations: 0, entries: 0 }
  );

  const sortDescending = (map) =>
    [...map.values()].sort((a, b) => b.credits - a.credits);

  return {
    range: rangeId,
    rangeLabel: RANGES[rangeId].label,
    timeZone: zone,
    unit,
    unitLabel: unitLabel(unit),
    ledgerAvailable,
    generationsAvailable,
    balance: user.credits,
    // The balance the window opened with — the figure the curve starts from.
    openingBalance,
    totals,
    series,
    breakdowns: {
      byStyle: sortDescending(byStyle),
      byColor: sortDescending(byColor),
    },
  };
}

/**
 * The tiles and the lists on the Overview tab.
 *
 * The generations are queried on their own rather than through
 * `/api/creations`, which returns every row the account has. This one
 * selects the handful of columns the dashboard shows and takes ten.
 */
export async function getOverview(userId) {
  // A generation that was killed mid-flight — by the platform's timeout, or
  // by a restart — was paid for and never delivered. The credits come back
  // here, because this is where the user goes to look at their balance: the
  // refund cannot depend on them happening to open the gallery.
  //
  // A sweep that fails is a problem, but it is not a reason to fail the
  // overview: the numbers below are still worth showing, and the sweep will
  // run again the next time.
  try {
    await retireStaleCreations(userId);
  } catch (err) {
    console.warn("[usage] could not retire stale generations:", err?.message);
  }

  let schemaComplete = true;

  /**
   * The account.
   *
   * The columns every account has and the ones the dashboard added are
   * asked for together, because a database that predates the dashboard
   * fails that query — so the first attempt carries everything and a
   * failure falls back to what every database has.
   *
   * A deployment whose database predates the dashboard still has to render:
   * the balance is worth showing, and the banner says what the owner has to
   * run to get the rest.
   */
  const readAccount = async () => {
    try {
      return await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          image: true,
          credits: true,
          createdAt: true,
          password: true,
          passwordChangedAt: true,
          theme: true,
          preferredStyle: true,
          preferredColor: true,
        },
      });
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      schemaComplete = false;
      console.warn(
        "[usage] the account columns the dashboard needs are missing:",
        err?.message
      );
      return prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          image: true,
          credits: true,
        },
      });
    }
  };

  /**
   * Everything the ledger has to say: what was bought, what was granted,
   * what was spent and then given back, and the two lists the tab shows.
   *
   * Five questions, asked together. Each one on its own would be a
   * separate trip to the database, and a chain of trips is what made this
   * tab slow.
   */
  const readLedger = async () => {
    try {
      const [byType, debits, givenBack, activity, purchases] = await Promise.all([
        prisma.creditTransaction.groupBy({
          by: ["type"],
          where: { userId },
          _sum: { amount: true },
        }),
        prisma.creditTransaction.aggregate({
          where: { userId, amount: { lt: 0 } },
          _sum: { amount: true },
        }),
        prisma.creditTransaction.aggregate({
          where: { userId, type: CREDIT_TYPES.REFUND },
          _sum: { amount: true },
        }),
        prisma.creditTransaction.findMany({
          where: { userId },
          select: {
            id: true,
            amount: true,
            type: true,
            note: true,
            createdAt: true,
          },
          orderBy: { id: "desc" },
          take: 8,
        }),
        prisma.creditTransaction.findMany({
          where: { userId, type: CREDIT_TYPES.PURCHASE },
          select: {
            id: true,
            amount: true,
            note: true,
            amountPaid: true,
            currency: true,
            createdAt: true,
          },
          orderBy: { id: "desc" },
          take: 25,
        }),
      ]);

      let spent = 0;
      let purchased = 0;
      let refunds = 0;
      let bonus = 0;

      for (const row of byType) {
        const amount = row._sum.amount || 0;
        if (row.type === CREDIT_TYPES.PURCHASE) purchased += amount;
        if (row.type === CREDIT_TYPES.BONUS) bonus += amount;
      }

      refunds = givenBack._sum.amount || 0;

      // The same rule the Usage tab uses: what was taken, less what was
      // given back. A generation that failed costs nothing, so the two tabs
      // of the dashboard cannot answer "how many credits did I spend?"
      // differently.
      spent = Math.max(0, -(debits._sum.amount || 0) - refunds);

      return { spent, purchased, refunds, bonus, activity, purchases };
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      return null;
    }
  };

  /**
   * The generations — how many there are, and the handful the tab lists.
   */
  const readGenerations = async () => {
    try {
      const [generationCount, recentGenerations] = await Promise.all([
        prisma.hairStyle.count({
          where: { userId, status: "completed" },
        }),
        prisma.hairStyle.findMany({
          where: { userId },
          select: {
            id: true,
            styleName: true,
            colorName: true,
            status: true,
            creditCost: true,
            createTime: true,
          },
          orderBy: { createTime: "desc" },
          take: 6,
        }),
      ]);
      return { generationCount, recentGenerations };
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      return { generationCount: 0, recentGenerations: [] };
    }
  };

  // One round. Four reads that do not depend on each other, asked together.
  const [account, googleAccounts, ledger, generations] = await Promise.all([
    readAccount(),
    prisma.account.count({
      where: { userId, provider: "google" },
    }),
    readLedger(),
    readGenerations(),
  ]);

  if (!account) return null;

  const ledgerAvailable = ledger !== null;
  const spent = ledger?.spent ?? 0;
  const purchased = ledger?.purchased ?? 0;
  const refunds = ledger?.refunds ?? 0;
  const bonus = ledger?.bonus ?? 0;
  const activity = ledger?.activity ?? [];
  const purchases = ledger?.purchases ?? [];
  const generationCount = generations.generationCount;
  const recentGenerations = generations.recentGenerations;

  // An account that has both a Google login and a password can use either,
  // so saying "Google" would be half the answer.
  const hasPassword = Boolean(account.password);
  const signInMethod =
    googleAccounts > 0 && hasPassword
      ? "both"
      : googleAccounts > 0
        ? "google"
        : "email";

  return {
    credits: account.credits,
    memberSince: account.createdAt || null,
    email: account.email,
    name: account.name,
    image: account.image,
    signInMethod,
    // Whether the account has a password of its own, and when it was last
    // changed. A Google-only account has neither.
    hasPassword,
    passwordChangedAt: account.passwordChangedAt || null,
    ledgerAvailable,
    // Whether the account row has every column the dashboard needs. It has
    // not, on a database that predates the dashboard — and the banner says
    // so rather than letting the tabs look empty for no reason.
    schemaComplete,
    totals: {
      spent,
      purchased,
      refunds,
      bonus,
      generations: generationCount,
    },
    activity,
    purchases,
    recentGenerations,
  };
}
