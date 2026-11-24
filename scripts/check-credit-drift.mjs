/**
 * Report any account whose balance disagrees with its credit ledger.
 *
 * The balance lives in `User.credits` and the history lives in
 * `CreditTransaction`. Both are written by the same function, so they should
 * always agree: the ledger should sum to exactly the balance.
 *
 * A row where they do not is a bug — a debit that never wrote its ledger
 * row, a refund that was paid twice, or a balance that was edited directly.
 * The dashboard would then draw a curve that does not end on the balance it
 * claims to show, so it is worth checking.
 *
 * **The one exception** is an account with no ledger rows at all. It signed
 * up before the ledger existed, so its balance was never recorded — the
 * ledger cannot explain it and is not supposed to. That is reported as
 * "pre-ledger" rather than as drift; the dashboard derives the missing
 * opening balance for exactly this case.
 *
 * This script only reads. It never writes.
 *
 *   node --env-file=.env scripts/check-credit-drift.mjs
 *
 * The database URL comes from the environment rather than from a file this
 * script reads, so nothing here can print or leak it.
 */
import { prisma } from "../src/lib/prisma.js";

/**
 * Partially hide an address.
 *
 * The report says *which* account is out of step, which is the whole point of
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
 * The comparison is done in SQL because that is where the numbers live.
 *
 * `SUM` and `COUNT` come back as BigInt — Prisma will not serialise a
 * BigInt, and a script that crashes on its own output is worse than one that
 * does not run — so they are converted to Number here.
 */
const rows = await prisma.$queryRaw`
  SELECT
    u.id,
    u.email,
    u.credits AS balance,
    COALESCE(SUM(t.amount), 0) AS ledger,
    COUNT(t.id) AS entries,
    (u.credits - COALESCE(SUM(t.amount), 0)) AS drift
  FROM "User" u
  LEFT JOIN "CreditTransaction" t ON t."userId" = u.id
  GROUP BY u.id, u.email, u.credits
  ORDER BY ABS(u.credits - COALESCE(SUM(t.amount), 0)) DESC, u.email
`;

const accounts = rows.map((row) => ({
  id: row.id,
  email: maskEmail(row.email),
  balance: Number(row.balance),
  ledger: Number(row.ledger),
  entries: Number(row.entries),
  drift: Number(row.drift),
  // An account with no ledger rows predates the ledger. Its balance is the
  // opening balance, and the ledger is not supposed to account for it.
  preLedger: Number(row.entries) === 0,
}));

if (accounts.length === 0) {
  console.log("No accounts found.");
} else {
  console.log(
    `${accounts.length} account(s), ${accounts.reduce(
      (total, account) => total + account.entries,
      0
    )} ledger row(s).`
  );
  console.log("");
  console.log(
    "email".padEnd(38) +
      "balance".padStart(10) +
      "ledger".padStart(10) +
      "drift".padStart(8) +
      "  note"
  );
  console.log("-".repeat(76));
  for (const account of accounts) {
    console.log(
      account.email.slice(0, 37).padEnd(38) +
        String(account.balance).padStart(10) +
        String(account.ledger).padStart(10) +
        String(account.drift).padStart(8) +
        (account.preLedger ? "  predates the ledger" : "")
    );
  }
}

const drifted = accounts.filter((account) => !account.preLedger && account.drift !== 0);
const preLedger = accounts.filter((account) => account.preLedger);

if (drifted.length > 0) {
  console.log("");
  console.error(
    `${drifted.length} account(s) disagree with their ledger. The dashboard's ` +
      "balance curve would not end on the balance it claims to show."
  );
  process.exitCode = 1;
} else {
  console.log("");
  console.log("Every balance agrees with its ledger.");
}

if (preLedger.length > 0) {
  console.log("");
  console.log(
    `${preLedger.length} account(s) predate the ledger, so their balance is the ` +
      "opening balance. The dashboard derives that; run " +
      "`scripts/cleanup-legacy-accounts.mjs --backfill-opening` to record it as " +
      "a ledger row instead."
  );
}

await prisma.$disconnect();
