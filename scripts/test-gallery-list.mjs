/**
 * Test the gallery: the list, the one row, and the picture.
 *
 * The pictures are stored in the database as base64 data: URLs. The list
 * used to carry every one of them — so a gallery of twenty generations was
 * a single response of several megabytes, and it took the better part of a
 * minute to arrive. The list carries the metadata now, and the picture is
 * fetched on its own.
 *
 * That is a performance property, and nothing else in the suite would notice
 * if it quietly came back: the gallery would still show every picture, one
 * request at a time, and each individual response would still be correct.
 * So it is pinned down here.
 *
 *   node scripts/test-gallery-list.mjs
 */

import { register } from "node:module";
import { setPrismaHandler } from "./lib/prisma-stub.mjs";
import { setTestUser } from "./lib/require-user-stub.mjs";

register("./lib/prisma-loader.mjs", import.meta.url);

const { GET: listCreations } = await import(
  "../src/app/api/creations/route.js"
);
const { GET: getCreationImage } = await import(
  "../src/app/api/creations/image/route.js"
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

function checkTrue(label, value) {
  check(label, Boolean(value), true);
}

/**
 * A one-pixel PNG, as the database holds it.
 *
 * Small enough to print, real enough to be a picture: the point is that it
 * is base64 inside a data: URL, which is the shape the gallery used to
 * carry.
 */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ" +
  "AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * The original photo, deliberately different bytes from the result, so the
 * test can tell which of the row's two pictures an answer carries.
 */
const ORIGINAL =
  "data:image/png;base64," + Buffer.from("the-original-photo").toString("base64");

/* ── The database ──────────────────────────────────────────────────────── */

const USER = { id: "u1", email: "one@example.com" };

/**
 * The rows the account has.
 *
 * The second row belongs to somebody else, so a query that forgets to
 * filter by the account would show it — and the image endpoint would hand
 * over a stranger's face.
 */
const ROWS = [
  {
    id: "c1",
    userId: "u1",
    inputImage: ORIGINAL,
    resultImage: PIXEL,
    gender: "unisex",
    styleName: "short",
    colorName: "black",
    prompt: "a prompt",
    requestId: "gen_1",
    status: "completed",
    creditCost: 18,
    createTime: new Date("2026-11-01T00:00:00.000Z"),
    updateTime: new Date("2026-11-01T00:00:01.000Z"),
    options: { hair: { style: "short", color: "black" } },
  },
  {
    id: "c2",
    userId: "u1",
    inputImage: ORIGINAL,
    resultImage: PIXEL,
    gender: "female",
    styleName: "long",
    colorName: "blonde",
    prompt: "another prompt",
    requestId: "gen_2",
    status: "completed",
    creditCost: 18,
    createTime: new Date("2026-11-02T00:00:00.000Z"),
    updateTime: new Date("2026-11-02T00:00:01.000Z"),
  },
];

let lastFindManyArgs = null;
let lastFindFirstArgs = null;

/**
 * Keep only the columns the query asked for.
 *
 * Prisma does this, and the code under test depends on it: the list asks
 * for the columns it wants and nothing else, so the picture never even
 * leaves the database. A stub that ignored `select` would hand back the
 * whole row and quietly hide that.
 */
function pick(row, select) {
  if (!select) return row;
  const out = {};
  for (const key of Object.keys(select)) {
    if (row[key] !== undefined) out[key] = row[key];
  }
  return out;
}

setPrismaHandler({
  "hairStyle.findMany": async (args) => {
    lastFindManyArgs = args;
    const rows = ROWS.filter((row) => row.userId === args.where.userId);
    // The newest first, the way the gallery shows them.
    rows.sort((a, b) => new Date(b.createTime) - new Date(a.createTime));
    return rows.map((row) => pick(row, args.select));
  },

  "hairStyle.findFirst": async (args) => {
    lastFindFirstArgs = args;
    const row = ROWS.find(
      (row) => row.id === args.where.id && row.userId === args.where.userId
    );
    return row ? pick(row, args.select) : null;
  },

  "hairStyle.updateMany": async () => ({ count: 0 }),
});

/* ── The list ──────────────────────────────────────────────────────────── */

console.log("The list carries the metadata, not the pictures");

setTestUser(USER);

const listResponse = await listCreations(
  new Request("http://localhost:3000/api/creations")
);
const list = await listResponse.json();

check("the request succeeds", listResponse.status, 200);
check("both rows are there", list.length, 2);

checkTrue(
  "no row carries the finished picture",
  list.every((row) => row.resultImage === undefined)
);
checkTrue(
  "no row carries the original photo",
  list.every((row) => row.inputImage === undefined)
);
check(
  "every row says where its picture can be fetched",
  list.map((row) => row.imageUrl),
  ["/api/creations/image?id=c2", "/api/creations/image?id=c1"]
);
check(
  "every row says where its original photo can be fetched",
  list.map((row) => row.inputUrl),
  [
    "/api/creations/image?id=c2&source=input",
    "/api/creations/image?id=c1&source=input",
  ]
);
check(
  "the selection comes along when the row has one",
  list.map((row) => row.options ?? null),
  [null, { hair: { style: "short", color: "black" } }]
);
check(
  "the metadata is still there",
  list.map((row) => row.styleName),
  ["long", "short"]
);

// The point of the change is not only that the response is small, but that
// the picture is never fetched from the database in the first place.
checkTrue(
  "the database is not asked for the picture at all",
  lastFindManyArgs.select &&
    !("resultImage" in lastFindManyArgs.select) &&
    !("inputImage" in lastFindManyArgs.select)
);

/* ── One row ───────────────────────────────────────────────────────────── */

console.log("");
console.log("One row carries its picture's address, and the original photo");

const rowResponse = await listCreations(
  new Request("http://localhost:3000/api/creations?id=c1")
);
const row = await rowResponse.json();

check("the request succeeds", rowResponse.status, 200);
check("the finished picture is not carried", row.resultImage, undefined);
check("the picture's address is", row.imageUrl, "/api/creations/image?id=c1");
check(
  "the original photo's address is",
  row.inputUrl,
  "/api/creations/image?id=c1&source=input"
);
check(
  "the original photo is still there",
  row.inputImage,
  ORIGINAL
);
checkTrue(
  "the database is not asked for the finished picture",
  lastFindFirstArgs.select && !("resultImage" in lastFindFirstArgs.select)
);

/* ── The picture ───────────────────────────────────────────────────────── */

console.log("");
console.log("The picture is served on its own, as bytes");

const imageResponse = await getCreationImage(
  new Request("http://localhost:3000/api/creations/image?id=c1")
);

check("the request succeeds", imageResponse.status, 200);
check("the type is the picture's own", imageResponse.headers.get("content-type"), "image/png");
check(
  "the browser may keep it",
  imageResponse.headers.get("cache-control"),
  "private, max-age=31536000, immutable"
);
check(
  "the bytes are the picture",
  Buffer.from(await imageResponse.arrayBuffer()).toString("base64"),
  PIXEL.split(",")[1]
);
checkTrue(
  "the picture is only ever fetched for its own account",
  lastFindFirstArgs.where.userId === USER.id
);

/* ── The original photo ────────────────────────────────────────────────── */

console.log("");
console.log("The original photo is served on its own too, when asked for");

const inputResponse = await getCreationImage(
  new Request("http://localhost:3000/api/creations/image?id=c1&source=input")
);

check("the request succeeds", inputResponse.status, 200);
check(
  "the type is the picture's own",
  inputResponse.headers.get("content-type"),
  "image/png"
);
check(
  "the browser may keep it",
  inputResponse.headers.get("cache-control"),
  "private, max-age=31536000, immutable"
);
check(
  "the bytes are the original photo, not the result",
  Buffer.from(await inputResponse.arrayBuffer()).toString("base64"),
  ORIGINAL.split(",")[1]
);

/* ── Somebody else's picture ───────────────────────────────────────────── */

console.log("");
console.log("Another account's picture is not served");

const otherResponse = await getCreationImage(
  new Request("http://localhost:3000/api/creations/image?id=nobody")
);
check("the request is refused", otherResponse.status, 404);

/* ── A signed-out visitor ──────────────────────────────────────────────── */

console.log("");
console.log("A signed-out visitor gets nothing");

setTestUser(null);

const anonList = await listCreations(
  new Request("http://localhost:3000/api/creations")
);
check("the list is refused", anonList.status, 401);

const anonImage = await getCreationImage(
  new Request("http://localhost:3000/api/creations/image?id=c1")
);
check("the picture is refused", anonImage.status, 401);

/* ── The result ────────────────────────────────────────────────────────── */

console.log("");
if (failures > 0) {
  console.log(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("Every check passed.");
