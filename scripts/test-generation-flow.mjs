/**
 * The checks for the generation flow.
 *
 * The picture is made in a request of its own, because the provider is slow
 * — its own fixed cost was measured at about thirty-seven seconds, and a
 * whole generation at eighteen to sixty-seven — and the platform gives a
 * request sixty seconds. So the generation is created in one request and
 * worked on in another, and the browser asks until the picture arrives.
 *
 * What has to be true:
 *
 *   - the create request writes the row and takes the credits, and answers
 *     at once with the row's id;
 *   - the attempt claims the row, so two of them cannot both make a picture;
 *   - an attempt that the provider was too slow for leaves the row
 *     unfinished and the credits where they are, so the browser can ask
 *     again;
 *   - giving up retires the row and gives the credits back;
 *   - a picture that arrives is written to the row and the row is complete.
 *
 * Run it:
 *
 *     node scripts/test-generation-flow.mjs
 */

import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const { setPrismaHandler } = await import("./lib/prisma-stub.mjs");
const { setTestUser } = await import("./lib/require-user-stub.mjs");
const {
  setProviderAnswer,
  getProviderCalls,
  resetProvider,
} = await import("./lib/minimax-stub.mjs");

const { POST: createGeneration } = await import(
  "../src/app/api/generation/route.js"
);
const { POST: runGeneration } = await import(
  "../src/app/api/generation/run/route.js"
);

let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log("  FAIL " + name);
  }
}

const USER = { id: "user_1", email: "one@example.com", credits: 100 };
const PHOTO = "data:image/jpeg;base64,cGhvdG8=";

/** A request the route handlers can read. */
function request(body) {
  return {
    json: async () => body,
  };
}

/**
 * The database, in memory.
 *
 * One row, one user's balance, one ledger. Enough for the flow.
 */
function makeDatabase({ missingAspectRatio = false } = {}) {
  const state = {
    row: null,
    credits: USER.credits,
    ledger: [],
    refunds: 0,
    calls: [],
    createArgs: [],
  };

  setPrismaHandler({
    "hairStyle.create": async (args) => {
      const { data, select } = args;
      state.calls.push("hairStyle.create");
      state.createArgs.push(args);

      if (missingAspectRatio) {
        // Prisma's default create return includes every model column. So a
        // fallback that merely removes aspectRatio from `data` still fails
        // unless it also restricts the RETURNING clause with `select`.
        const returningNewColumn = !select || select.aspectRatio;
        if (Object.hasOwn(data, "aspectRatio") || returningNewColumn) {
          const err = new Error(
            "The column `HairStyle.aspectRatio` does not exist in the current database."
          );
          err.code = "P2022";
          throw err;
        }
      }

      state.row = {
        id: "row_1",
        userId: USER.id,
        inputImage: data.inputImage,
        resultImage: "",
        prompt: data.prompt,
        status: data.status,
        creditCost: data.creditCost,
        options: data.options ?? null,
        createTime: new Date(),
      };
      return state.row;
    },

    "hairStyle.findFirst": async ({ select } = {}) => {
      state.calls.push("hairStyle.findFirst");
      if (missingAspectRatio && select?.aspectRatio) {
        const err = new Error(
          "The column `HairStyle.aspectRatio` does not exist in the current database."
        );
        err.code = "P2022";
        throw err;
      }
      return state.row;
    },

    "hairStyle.updateMany": async ({ where, data }) => {
      state.calls.push("hairStyle.updateMany");
      const matches =
        !where.status ||
        (Array.isArray(where.status)
          ? where.status.includes(state.row.status)
          : where.status === state.row.status);
      if (!matches) return { count: 0 };
      Object.assign(state.row, data);
      return { count: 1 };
    },

    "hairStyle.update": async ({ data }) => {
      state.calls.push("hairStyle.update");
      Object.assign(state.row, data);
      return state.row;
    },

    "hairStyle.delete": async () => {
      state.calls.push("hairStyle.delete");
      state.row = null;
      return {};
    },

    "creditTransaction.findUnique": async ({ where }) => {
      state.calls.push("creditTransaction.findUnique");
      return state.ledger.find((t) => t.reference === where.reference) ?? null;
    },

    "creditTransaction.create": async ({ data }) => {
      state.calls.push("creditTransaction.create");
      const transaction = { id: `tx_${state.ledger.length + 1}`, ...data };
      state.ledger.push(transaction);
      return transaction;
    },

    "user.updateMany": async ({ data }) => {
      state.calls.push("user.updateMany");
      state.credits -= data.credits.decrement ?? 0;
      return { count: 1 };
    },

    "user.update": async ({ data }) => {
      state.calls.push("user.update");
      state.credits += data.credits?.increment ?? 0;
      return { id: USER.id, credits: state.credits };
    },
  });

  return { state };
}

/** The create request's body. */
function createBody(extra = {}) {
  return {
    inputImage: PHOTO,
    gender: "female",
    sourceWidth: 900,
    sourceHeight: 1200,
    options: { hair: { style: "curly", color: "auburn" } },
    aspectRatio: null,
    customPrompt: "",
    ...extra,
  };
}

/* ── the create request ─────────────────────────────────────────────────── */

console.log("\nThe create request");

{
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  const res = await createGeneration(request(createBody()));
  const body = await res.json();

  check("the create request answers at once, not with a picture", res.status === 202);
  check("the create request says the generation is under way", body.status === "processing");
  check("the create request hands back the row's id", body.id === "row_1");
  check("the create request says which shape was chosen", body.aspectRatio === "3:4");
  check("the row exists", db.state.row !== null);
  check("the row is waiting for a picture", db.state.row.status === "processing");
  check("the prompt is on the row", db.state.row.prompt.includes("curly"));
  check("the credits were taken once", db.state.credits === USER.credits - 18);
  check("the credits were taken once, in the ledger", db.state.ledger.length === 1);
  check("the ledger entry names the generation",
    db.state.ledger[0].reference === "gen:row_1");
  check("the provider was not called", getProviderCalls().length === 0);
}

{
  // The live failure: the database has no aspectRatio column. The first
  // insert fails, and the fallback must also stop Prisma returning that
  // column. Removing it from `data` alone is not enough.
  const db = makeDatabase({ missingAspectRatio: true });
  setTestUser(USER);
  resetProvider();

  const res = await createGeneration(request(createBody()));
  const body = await res.json();

  check("a database without aspectRatio still accepts the generation", res.status === 202);
  check("the fallback returns the new row's id", body.id === "row_1");
  check("the fallback was attempted", db.state.createArgs.length === 2);

  const fallback = db.state.createArgs[1];
  check("the fallback does not insert aspectRatio",
    !Object.hasOwn(fallback.data, "aspectRatio"));
  check("the fallback does not return aspectRatio either",
    fallback.select?.id === true && fallback.select?.aspectRatio !== true);
  check("the credits are still taken exactly once",
    db.state.credits === USER.credits - 18 && db.state.ledger.length === 1);
}

{
  // The picture is made in another request, so the create request must not
  // wait for it — and it must not have called the provider either.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  const startedAt = Date.now();
  await createGeneration(request(createBody()));
  const elapsed = Date.now() - startedAt;

  check("the create request does not wait for the picture", elapsed < 2000);
}

{
  // An anonymous visitor gets nothing.
  makeDatabase();
  setTestUser(null);
  resetProvider();

  const res = await createGeneration(request(createBody()));
  check("an anonymous visitor is refused", res.status === 401);
}

{
  // A prompt the provider cannot take is refused before anything is charged.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  const res = await createGeneration(
    request(createBody({ options: { hair: { style: "not-a-style" } } }))
  );

  check("an unknown option is refused", res.status === 400);
  check("nothing was charged for a refused request", db.state.credits === USER.credits);
  check("no row was written for a refused request", db.state.row === null);
}

/* ── the attempt ────────────────────────────────────────────────────────── */

console.log("\nThe attempt");

{
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));
  setProviderAnswer({ image: "data:image/jpeg;base64,bWFrZXI=" });

  const res = await runGeneration(request({ id: "row_1", aspectRatio: "3:4" }));
  const body = await res.json();

  check("the attempt completes the row", body.status === "completed");
  check("the attempt says where the picture is", body.imageUrl === "/api/creations/image?id=row_1");
  check("the picture is on the row", db.state.row.resultImage === "data:image/jpeg;base64,bWFrZXI=");
  check("the row is complete", db.state.row.status === "completed");
  check("the provider was asked once", getProviderCalls().length === 1);
  check("the provider was sent the prompt from the row",
    getProviderCalls()[0].prompt === db.state.row.prompt);
  check("the provider was sent the shape the create request chose",
    getProviderCalls()[0].aspectRatio === "3:4");
  check("the credits were not taken twice", db.state.credits === USER.credits - 18);
}

{
  // The whole live failure shape: neither create nor the attempt's read can
  // use the new column. Both fall back, and the provider is finally called.
  const db = makeDatabase({ missingAspectRatio: true });
  setTestUser(USER);
  resetProvider();

  const created = await createGeneration(request(createBody()));
  check("a database without the column creates the row", created.status === 202);

  setProviderAnswer({ image: "data:image/jpeg;base64,bWFrZXI=" });
  const res = await runGeneration(request({ id: "row_1", aspectRatio: "3:4" }));
  const body = await res.json();

  check("a database without the column still reaches the provider",
    getProviderCalls().length === 1);
  check("the browser's echoed ratio keeps the requested shape",
    getProviderCalls()[0]?.aspectRatio === "3:4");
  check("the generation completes without the column", body.status === "completed");
}

{
  // Two attempts at once must not both make a picture: the second one
  // finds the row claimed and says so.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));

  // The first attempt claims the row and is left holding it.
  db.state.row.status = "running";
  setProviderAnswer({ image: "data:image/jpeg;base64,bWFrZXI=" });

  const res = await runGeneration(request({ id: "row_1" }));
  const body = await res.json();

  check("a claimed row is not taken twice", body.status === "running");
  check("the provider was not asked", getProviderCalls().length === 0);
}

{
  // A provider that is too slow leaves the row unfinished and the credits
  // where they are, so the browser can ask again.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));
  setProviderAnswer({
    error: Object.assign(new Error("MiniMax did not answer in time."), {
      code: "timeout",
      retryable: true,
    }),
  });

  const res = await runGeneration(request({ id: "row_1" }));
  const body = await res.json();

  check("a slow provider leaves the generation under way", body.status === "processing");
  check("the browser is told to try again", body.retryable === true);
  check("the row is waiting again", db.state.row.status === "processing");
  check("the credits are still held", db.state.credits === USER.credits - 18);
  check("nothing was refunded yet", db.state.ledger.length === 1);
}

{
  // A provider that refuses for good retires the row and gives the credits
  // back.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));
  setProviderAnswer({
    error: Object.assign(new Error("MiniMax rejected the request."), {
      code: "invalid_parameters",
    }),
  });

  const res = await runGeneration(request({ id: "row_1" }));
  const body = await res.json();

  check("a refusal fails the generation", body.status === "failed");
  check("the reason is passed on", body.error.includes("rejected"));
  check("the row is failed", db.state.row.status === "failed");
  check("the credits came back", db.state.credits === USER.credits);
  check("the refund is in the ledger", db.state.ledger.length === 2);
  check("the refund names the generation",
    db.state.ledger[1].reference === "refund:row_1");
}

{
  // Giving up: the browser ran out of patience and the row is retired.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));

  const res = await runGeneration(request({ id: "row_1", abandon: true }));
  const body = await res.json();

  check("giving up fails the generation", body.status === "failed");
  check("the row is failed", db.state.row.status === "failed");
  check("the credits came back", db.state.credits === USER.credits);
  check("the refund is in the ledger", db.state.ledger.length === 2);
}

{
  // A row that is already settled is answered without touching the
  // provider — so a browser that asks again does not pay twice.
  const db = makeDatabase();
  setTestUser(USER);
  resetProvider();

  await createGeneration(request(createBody()));
  setProviderAnswer({ image: "data:image/jpeg;base64,bWFrZXI=" });
  await runGeneration(request({ id: "row_1" }));

  const callsAfterTheFirst = getProviderCalls().length;
  const res = await runGeneration(request({ id: "row_1" }));
  const body = await res.json();

  check("a settled row answers straight away", body.status === "completed");
  check("the provider was not asked again", getProviderCalls().length === callsAfterTheFirst);
}

{
  // Somebody else's row is not found.
  makeDatabase();
  setTestUser(USER);
  resetProvider();

  const res = await runGeneration(request({ id: "row_1" }));
  check("an unknown generation is not found", res.status === 404);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
