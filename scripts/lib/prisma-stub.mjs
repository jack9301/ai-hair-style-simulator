/**
 * A stand-in for `src/lib/prisma.js`, for tests that must not touch the
 * database.
 *
 * The handler is set by the test: every call the code under test makes is
 * answered by a function the test wrote, and a call the test did not
 * anticipate fails loudly rather than quietly returning nothing.
 *
 * The Prisma client is replaced with a loader — see `prisma-loader.mjs` —
 * so the module under test is the real one, unmodified.
 */

const state = { handler: null };

/** Answer every Prisma call with the test's own functions. */
export function setPrismaHandler(handler) {
  state.handler = handler;
}

/** The handler currently installed, for a test that wants to inspect it. */
export function getPrismaHandler() {
  return state.handler;
}

export const prisma = new Proxy(
  {},
  {
    get: (_target, model) =>
      new Proxy(
        {},
        {
          get: (_t, method) => async (...args) => {
            const name = `${model}.${method}`;
            const handler = state.handler && state.handler[name];
            if (!handler) {
              throw new Error(`The prisma stub has no handler for ${name}`);
            }
            return handler(...args);
          },
        }
      ),
  }
);
