// Telling a database that is behind the code apart from every other failure.
//
// The dashboard has to survive a database that predates it. A deployment
// whose schema was never pushed still signs in and still generates; what it
// cannot do is show a history. The answer there is an empty history and a
// banner saying what to run — not a 500.
//
// It lives in its own module rather than in `prisma.js` because the tests
// replace `prisma.js` with a stub, and this has to be the real thing for
// them to be testing anything.

/**
 * Is this error the database saying that a table or a column is not there?
 *
 * The codes have moved between Prisma versions and the driver adapter
 * reports the raw Postgres ones, so all of them are checked: P2021 for a
 * missing table, P2022 for a column that is not there, 42P01 and 42703 for
 * the same two things from Postgres itself. The message is checked as well,
 * because it is the one thing every version agrees on.
 */
export function isMissingSchemaError(err) {
  if (!err) return false;

  if (err.code === "P2021" || err.code === "P2022") return true;

  const metaCode = err.meta?.code;
  if (metaCode === "42703" || metaCode === "42P01") return true;

  const message = String(err.message || "");
  return (
    /column .* does not exist/i.test(message) ||
    /relation .* does not exist/i.test(message) ||
    /does not exist in the current database/i.test(message)
  );
}
