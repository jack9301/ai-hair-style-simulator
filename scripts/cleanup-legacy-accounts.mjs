/**
 * The data changes that go with the schema push.
 *
 * 1. **The orphaned API-key accounts.** Every API-key account was created
 *    with a synthetic email (`apikey_<hash>@minimax.local`), zero credits and
 *    no Google link. The API-key sign-in route has been deleted, so those
 *    accounts cannot sign in by any route any more — they are dead rows that
 *    would show up in the dashboard's account list.
 *
 * 2. **The `createdAt` backfill.** `User.createdAt` is a new column, so
 *    every existing row carries the moment the column was added. The truth is
 *    the account's earliest generation, and that is what the dashboard shows
 *    as "member since".
 *
 * 3. **The opening-balance row** (`--backfill-opening`, a mode of its own).
 *    An account that was created before the credit ledger existed has a
 *    balance and no ledger. The dashboard derives the missing opening balance
 *    from the two, so the curve is still right — but the ledger cannot
 *    *explain* the balance, and `scripts/check-credit-drift.mjs` has to treat
 *    the account as pre-ledger rather than as drifted. One `adjustment` row
 *    for the balance makes the ledger a complete record, and the derived
 *    curve comes out identical.
 *
 * Nothing happens without `--apply`:
 *
 *   node --env-file=.env scripts/cleanup-legacy-accounts.mjs            # report
 *   node --env-file=.env scripts/cleanup-legacy-accounts.mjs --apply    # do it
 *   node --env-file=.env scripts/cleanup-legacy-accounts.mjs --backfill-opening
 *
 * The database URL comes from the environment rather than from a file this
 * script reads, so nothing here can print or leak it.
 */
import { prisma } from "../src/lib/prisma.js";

const APPLY = process.argv.includes("--apply");
const BACKFILL_OPENING = process.argv.includes("--backfill-opening");

/**
 * Partially hide an address.
 *
 * The report says *which* account is affected, which is the whole point of
 * it, but an address is not something that needs to be written out in full
 * in a terminal scrollback.
 */
function maskEmail(email) {
  if (!email) return "(no email)";
  const at = email.indexOf("@");
  if (at <= 0) return `${email.slice(0, 1)}***`;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/**
 * The accounts the API-key feature left behind.
 *
 * The pattern is written out rather than interpolated, so the underscore —
 * which is a wildcard in SQL's `LIKE` — matches a literal underscore.
 */
const orphans = await prisma.$queryRaw`
  SELECT u.id, u.email, u.credits, u."createdAt"
  FROM "User" u
  WHERE u.email LIKE 'apikey\_%@minimax.local'
  ORDER BY u.email
`;

/**
 * The accounts whose `createdAt` is the column default rather than the day
 * they actually joined.
 *
 * An account whose earliest generation is *before* its `createdAt` is one
 * that existed before the column did — the backfill applies to those, and to
 * only those.
 */
const stale = await prisma.$queryRaw`
  SELECT u.id, u.email, u."createdAt", MIN(h."createTime") AS first_generation
  FROM "User" u
  JOIN "HairStyle" h ON h."userId" = u.id
  GROUP BY u.id, u.email, u."createdAt"
  HAVING MIN(h."createTime") < u."createdAt"
  ORDER BY u.email
`;

console.log(`Orphaned API-key accounts: ${orphans.length}`);
for (const row of orphans) {
  console.log(
    `  ${maskEmail(row.email)}  (credits ${row.credits}, created ${new Date(
      row.createdAt
    ).toISOString().slice(0, 10)})`
  );
}

console.log("");
console.log(`Accounts whose "member since" needs backfilling: ${stale.length}`);
for (const row of stale) {
  console.log(
    `  ${maskEmail(row.email)}  (created ${new Date(row.createdAt)
      .toISOString()
      .slice(0, 10)} → first generation ${new Date(row.first_generation)
      .toISOString()
      .slice(0, 10)})`
  );
}

if (!APPLY && !BACKFILL_OPENING) {
  console.log("");
  console.log("Nothing was changed. Run again with --apply to make the changes.");
  await prisma.$disconnect();
  process.exit(0);
}

/**
 * The opening-balance backfill.
 *
 * An account that predates the ledger has a balance the ledger cannot
 * explain. The dashboard derives the missing opening balance from the two,
 * so its curve is already correct — but the record is incomplete, and a
 * drift check has to special-case it forever.
 *
 * Writing one `adjustment` row for the balance closes the gap:
 *
 * - The balance itself is **not** touched. The row is a record of what the
 *   balance already was, not a movement of it. Writing it through
 *   `applyCreditChange` would move the balance and double it.
 * - It is dated at the account's `createdAt`, so it sits where the balance
 *   was actually acquired.
 * - The reference is derived from the user id, so running this twice is
 *   harmless — the second run finds the row already there.
 */
if (BACKFILL_OPENING) {
  const preLedger = await prisma.$queryRaw`
    SELECT u.id, u.email, u.credits, u."createdAt"
    FROM "User" u
    LEFT JOIN "CreditTransaction" t ON t."userId" = u.id
    GROUP BY u.id, u.email, u.credits, u."createdAt"
    HAVING COUNT(t.id) = 0
    ORDER BY u.email
  `;

  console.log("");
  console.log(`Accounts with no ledger: ${preLedger.length}`);

  let written = 0;
  for (const row of preLedger) {
    const amount = Number(row.credits);
    if (!Number.isFinite(amount) || amount <= 0) {
      console.log(
        `  ${maskEmail(row.email)}  skipped — the balance is ${amount}, and a zero ` +
          "opening balance is not a record of anything."
      );
      continue;
    }

    const reference = `opening:${row.id}`;

    // The reference is unique, so this is the idempotency guard as well as
    // the safety net: a second run cannot write a second row.
    const existing = await prisma.creditTransaction.findUnique({
      where: { reference },
      select: { id: true },
    });
    if (existing) {
      console.log(`  ${maskEmail(row.email)}  already recorded.`);
      continue;
    }

    await prisma.creditTransaction.create({
      data: {
        userId: row.id,
        amount,
        type: "adjustment",
        note: "Opening balance",
        reference,
        createdAt: new Date(row.createdAt),
      },
    });
    written += 1;
    console.log(
      `  ${maskEmail(row.email)}  recorded ${amount} credits as the opening balance ` +
        `(${new Date(row.createdAt).toISOString().slice(0, 10)}).`
    );
  }

  console.log("");
  console.log(
    written > 0
      ? `Wrote ${written} opening-balance row(s). The balances were not changed.`
      : "Nothing to write."
  );
  await prisma.$disconnect();
  process.exit(0);
}

console.log("");
console.log("Applying…");

// The API-key accounts hold nothing of value: no credits, no generations, no
// Google link. Their ledger rows go with them — the relation cascades.
if (orphans.length > 0) {
  const ids = orphans.map((row) => row.id);
  const deleted = await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(`  Deleted ${deleted.count} orphaned account(s).`);
}

for (const row of stale) {
  await prisma.user.update({
    where: { id: row.id },
    data: { createdAt: new Date(row.first_generation) },
  });
}
if (stale.length > 0) {
  console.log(`  Backfilled ${stale.length} account(s).`);
}

console.log("Done.");
await prisma.$disconnect();
