/**
 * The loader that swaps the real Prisma client for the stub.
 *
 * `src/lib/services/*.js` import `../prisma`, which opens a connection to
 * the database. A test must not do that, so this hook redirects that one
 * module to `prisma-stub.mjs` and lets everything else resolve normally.
 *
 * It also redirects `require-user`, which asks next-auth for the session —
 * and next-auth cannot answer that outside a request. A test that wants to
 * exercise a route handler needs to be somebody, and the stub lets the test
 * say who.
 *
 * It also fills in the file extension Next resolves but plain Node does
 * not, so the same source runs under `node` unchanged.
 */

const STUB = new URL("./prisma-stub.mjs", import.meta.url).href;
const USER_STUB = new URL("./require-user-stub.mjs", import.meta.url).href;
const PROVIDER_STUB = new URL("./minimax-stub.mjs", import.meta.url).href;
const REAL = /\/src\/lib\/prisma\.js$/;
const REAL_USER = /\/src\/lib\/require-user\.js$/;
const REAL_PROVIDER = /\/src\/lib\/ai\/providers\/minimax\.js$/;

function stubbed(resolved) {
  const url = decodeURIComponent(resolved.url);
  if (REAL.test(url)) {
    return { url: STUB, shortCircuit: true };
  }
  if (REAL_USER.test(url)) {
    return { url: USER_STUB, shortCircuit: true };
  }
  if (REAL_PROVIDER.test(url)) {
    return { url: PROVIDER_STUB, shortCircuit: true };
  }
  return resolved;
}

export async function resolve(specifier, context, nextResolve) {
  try {
    return stubbed(await nextResolve(specifier, context));
  } catch (err) {
    // Next resolves `next/server` and `./lib/prisma` without the file
    // extension; plain Node does not. The extension is added here, so the
    // same source runs under `node` unchanged. A directory is the same
    // problem — Next resolves `./lib/ai` to `./lib/ai/index.js`.
    const missing =
      err?.code === "ERR_MODULE_NOT_FOUND" ||
      err?.code === "ERR_UNSUPPORTED_DIR_IMPORT";

    if (missing && !/\.[a-z]+$/i.test(specifier)) {
      for (const candidate of [`${specifier}.js`, `${specifier}/index.js`]) {
        try {
          return stubbed(await nextResolve(candidate, context));
        } catch {
          // Try the next shape.
        }
      }
    }
    throw err;
  }
}
