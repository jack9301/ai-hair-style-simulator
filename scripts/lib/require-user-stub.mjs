/**
 * A stand-in for `src/lib/require-user.js`, for tests that must not talk to
 * next-auth.
 *
 * `requireUser` asks next-auth for the session, and next-auth can only
 * answer that inside a request. A test that wants to exercise a route
 * handler has to be somebody, so the test says who — or says nobody, to
 * check that a route refuses an anonymous visitor.
 *
 * The module is replaced with a loader — see `prisma-loader.mjs` — so the
 * code under test is the real one, unmodified.
 */

let current = null;

/** The user the next call to `requireUser` will see. */
export function setTestUser(user) {
  current = user;
}

/** The user the next call to `requireUser` will see. */
export function getTestUser() {
  return current;
}

export async function requireUser() {
  return current;
}
