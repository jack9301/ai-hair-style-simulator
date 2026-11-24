/**
 * Test the sweep that gives the credits back for a generation that never
 * finished.
 *
 * The provider is called inside a function with a 60-second ceiling. A
 * request that is killed at that ceiling leaves a creation stuck in
 * "processing" and the user 18 credits poorer, for a picture that does not
 * exist. The sweep is what turns that back into a refund.
 *
 * It matters that the refund happens *once*. The sweep runs from more than
 * one place — the gallery, and the dashboard — and they can overlap, so the
 * second one to arrive has to find the credits already back.
 *
 *   node scripts/test-stale-refunds.mjs
 */

import { register } from "node:module";
import { setPrismaHandler } from "./lib/prisma-stub.mjs";

register("./lib/prisma-loader.mjs", import.meta.url);

const { retireStaleCreations, retireStaleCreation } = await import(
  "../src/lib/services/creations.js"
);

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
 * Does a row satisfy a Prisma `where`?
 *
 * A condition is either an exact value or an object of operators. The sweep
 * asks for `status: { in: [...] }` — a row that is still unfinished, whether
 * it is waiting for an attempt or an attempt is making it — and a test that
 * only understands exact equality would quietly match nothing and look as
 * though the sweep did nothing.
 */
function matches(row, where = {}) {
  for (const [field, condition] of Object.entries(where)) {
    if (field === "OR") {
      if (!condition.some((branch) => matches(row, branch))) return false;
      continue;
    }
    if (condition !== null && typeof condition === "object") {
      if (condition.in !== undefined && !condition.in.includes(row[field])) {
        return false;
      }
      if (condition.lt !== undefined && !(new Date(row[field]) < new Date(condition.lt))) {
        return false;
      }
      if (condition.lte !== undefined && !(new Date(row[field]) <= new Date(condition.lte))) {
        return false;
      }
      if (condition.gte !== undefined && !(row[field] >= condition.gte)) {
        return false;
      }
      if (condition.gt !== undefined && !(row[field] > condition.gt)) {
        return false;
      }
      if (condition.not !== undefined && row[field] === condition.not) {
        return false;
      }
      if (condition.equals !== undefined && row[field] !== condition.equals) {
        return false;
      }
      continue;
    }
    if (row[field] !== condition) return false;
  }
  return true;
}

const MINUTE = 60 * 1000;

/**
 * An in-memory database with just enough of Prisma's behaviour to be
 * honest: the balance moves, the ledger records it, and a reference can
 * only be used once.
 */
function fakeDb({ credits, creations = [], ledger = [] }) {
  const state = {
    credits,
    creations: creations.map((row, index) => ({ id: index + 1, ...row })),
    ledger: ledger.map((row, index) => ({ id: index + 1, ...row })),
    nextLedgerId: ledger.length + 1,
  };

  setPrismaHandler({
    "hairStyle.findMany": async ({ where }) => {
      return state.creations.filter((row) => matches(row, where));
    },

    "hairStyle.updateMany": async ({ where, data }) => {
      const row = state.creations.find((c) => c.id === where.id);
      if (!row) return { count: 0 };
      if (!matches(row, where)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },

    "creditTransaction.findUnique": async ({ where }) => {
      const found = state.ledger.find((row) => row.reference === where.reference);
      return found || null;
    },

    "creditTransaction.create": async ({ data }) => {
      if (
        data.reference &&
        state.ledger.some((row) => row.reference === data.reference)
      ) {
        const err = new Error("Unique constraint failed on reference");
        err.code = "P2002";
        throw err;
      }
      const row = { id: state.nextLedgerId++, ...data };
      state.ledger.push(row);
      return row;
    },

    "user.updateMany": async ({ where, data }) => {
      if (where.credits?.gte !== undefined && state.credits < where.credits.gte) {
        return { count: 0 };
      }
      state.credits -= data.credits.decrement;
      return { count: 1 };
    },

    "user.update": async ({ data }) => {
      if (data.credits?.increment !== undefined) {
        state.credits += data.credits.increment;
      }
      if (data.credits?.decrement !== undefined) {
        state.credits -= data.credits.decrement;
      }
      return { credits: state.credits };
    },
  });

  return state;
}

/* ── The cases ─────────────────────────────────────────────────────────── */

console.log("A generation killed at the platform's ceiling is refunded");
{
  const state = fakeDb({
    credits: 0,
    creations: [
      {
        userId: "u1",
        status: "processing",
        creditCost: 18,
        createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
      },
    ],
    // The charge went through; the picture never arrived.
    ledger: [
      { userId: "u1", amount: -18, type: "generation", reference: "gen:1" },
    ],
  });

  const retired = await retireStaleCreations("u1");

  check("the stuck creation was retired", retired, 1);
  check("the credits are back", state.credits, 18);
  check(
    "one refund row",
    state.ledger.filter((row) => row.type === "refund").length,
    1
  );
  check(
    "the refund carries the reference the guard keys on",
    state.ledger.find((row) => row.type === "refund").reference,
    "refund:1"
  );
  check("the row is marked failed", state.creations[0].status, "failed");
  check("the row no longer claims a cost", state.creations[0].creditCost, 0);
}

console.log("\nA generation that is still running is left alone");
{
  const state = fakeDb({
    credits: 0,
    creations: [
      {
        userId: "u1",
        status: "processing",
        creditCost: 18,
        createTime: new Date(Date.now() - 2 * MINUTE).toISOString(),
      },
    ],
    ledger: [
      { userId: "u1", amount: -18, type: "generation", reference: "gen:1" },
    ],
  });

  const retired = await retireStaleCreations("u1");

  check("nothing was retired", retired, 0);
  check("the row is still processing", state.creations[0].status, "processing");
  check("the credits have not moved", state.credits, 0);
  check("no refund row", state.ledger.filter((row) => row.type === "refund").length, 0);
}

console.log("\nA finished generation is never touched");
{
  const state = fakeDb({
    credits: 0,
    creations: [
      {
        userId: "u1",
        status: "completed",
        creditCost: 18,
        createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
      },
    ],
    ledger: [
      { userId: "u1", amount: -18, type: "generation", reference: "gen:1" },
    ],
  });

  const retired = await retireStaleCreations("u1");

  check("nothing was retired", retired, 0);
  check("the credits have not moved", state.credits, 0);
}

console.log("\nSweeping twice refunds once");
{
  const state = fakeDb({
    credits: 0,
    creations: [
      {
        userId: "u1",
        status: "processing",
        creditCost: 18,
        createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
      },
    ],
    ledger: [
      { userId: "u1", amount: -18, type: "generation", reference: "gen:1" },
    ],
  });

  await retireStaleCreations("u1");
  await retireStaleCreations("u1");

  check("the credits are back once", state.credits, 18);
  check(
    "one refund row",
    state.ledger.filter((row) => row.type === "refund").length,
    1
  );
}

console.log("\nTwo sweeps at once refund once");
{
  const state = fakeDb({
    credits: 0,
    creations: [
      {
        userId: "u1",
        status: "processing",
        creditCost: 18,
        createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
      },
    ],
    ledger: [
      { userId: "u1", amount: -18, type: "generation", reference: "gen:1" },
    ],
  });

  await Promise.all([retireStaleCreations("u1"), retireStaleCreations("u1")]);

  check("the credits are back once", state.credits, 18);
  check(
    "one refund row",
    state.ledger.filter((row) => row.type === "refund").length,
    1
  );
}

console.log("\nA creation that was never charged is not refunded");
{
  const state = fakeDb({
    credits: 100,
    creations: [
      {
        userId: "u1",
        status: "processing",
        creditCost: 0,
        createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
      },
    ],
    ledger: [],
  });

  const retired = await retireStaleCreation({
    id: 1,
    userId: "u1",
    status: "processing",
    createTime: new Date(Date.now() - 20 * MINUTE).toISOString(),
  });

  check("the row was retired", retired, true);
  check("no credits were given", state.credits, 100);
  check("no refund row", state.ledger.filter((row) => row.type === "refund").length, 0);
}

console.log("");
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log("Every check passed.");
}
