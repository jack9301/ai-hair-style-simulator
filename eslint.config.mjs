import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

/**
 * The credit balance has exactly one writer.
 *
 * `src/lib/services/user.js` owns `User.credits`, and every movement of the
 * balance is recorded in the `CreditTransaction` ledger beside it. A balance
 * that moves without a ledger row behind it cannot be explained to the user
 * and cannot be audited — and the dashboard's balance curve, which is derived
 * from the ledger, would then draw a line that does not end on the balance it
 * claims to show.
 *
 * Two things keep that true. One is the drift check
 * (`scripts/check-credit-drift.mjs`), which compares the balance against the
 * ledger across every account. The other is this rule, which stops the second
 * writer from being written in the first place.
 *
 * The rule is deliberately narrow: it bans writing `credits` through a
 * `prisma.user.update` / `updateMany`, and only outside the file that owns
 * the balance. Creating an account with a starting balance is allowed, and so
 * is every other column — `sessionVersion` is bumped in two places.
 */
const creditWriterRule = {
  files: ["src/**/*.js"],
  ignores: ["src/lib/services/user.js"],
  rules: {
    "no-restricted-syntax": [
      "error",
      {
        selector:
          "CallExpression[callee.type='MemberExpression'][callee.property.name=/^(update|updateMany)$/][callee.object.type='MemberExpression'][callee.object.property.name='user'] > ObjectExpression > Property[key.name='data'] > ObjectExpression > Property[key.name='credits']",
        message:
          "User.credits is written in exactly one place: src/lib/services/user.js, which records every movement in the CreditTransaction ledger. Use applyCreditChange() from that module instead — a balance that moves without a ledger row behind it cannot be explained or audited.",
      },
    ],
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Build output from an earlier Cloudflare/OpenNext attempt. It is
    // generated code, it is already out of git, and linting it says
    // nothing about this app.
    ".open-next/**",
    ".wrangler/**",
  ]),
  creditWriterRule,
]);

export default eslintConfig;
