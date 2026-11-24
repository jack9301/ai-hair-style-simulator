/**
 * Checks for restoring the Studio's working state between pages.
 *
 *     node scripts/test-workspace-storage.mjs
 */
import { register } from "node:module";

register("./lib/prisma-loader.mjs", import.meta.url);

const {
  emptyWorkspaceSnapshot,
  loadWorkspaceSnapshot,
  sanitizeWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  workspaceStorageKey,
} = await import("../src/lib/workspace-storage.js");

const RATIOS = ["1:1", "2:3", "3:4", "9:16"];
let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log("  FAIL " + name);
  }
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const complete = {
  inputImage: "data:image/jpeg;base64,cGhvdG8=",
  sourceSize: { width: 900, height: 1200 },
  selection: {
    hair: { style: "curly", color: "auburn" },
    emotion: { emotion: "crying" },
    background: { scene: "library" },
  },
  customPrompt: "soft window light",
  enhanceFace: false,
  gender: "female",
  aspectRatio: "3:4",
  resultImageUrl: "/api/creations/image?id=row_123-abc",
  resultSize: { width: 864, height: 1152 },
  creationId: "row_123-abc",
};

const storage = memoryStorage();
const key = workspaceStorageKey("user_1");

check("a complete workspace saves", saveWorkspaceSnapshot(storage, key, complete, RATIOS));
const restored = loadWorkspaceSnapshot(storage, key, RATIOS);
check("the uploaded photo survives", restored?.inputImage === complete.inputImage);
check("the photo's size survives", restored?.sourceSize?.width === 900 && restored?.sourceSize?.height === 1200);
check("the picker selection survives",
  restored?.selection?.background?.scene === "library" &&
  restored?.selection?.emotion?.emotion === "crying");
check("the free text survives", restored?.customPrompt === complete.customPrompt);
check("the face-detail toggle survives", restored?.enhanceFace === false);
check("the gender survives", restored?.gender === "female");
check("the chosen ratio survives", restored?.aspectRatio === "3:4");
check("the latest result survives", restored?.resultImageUrl === complete.resultImageUrl);
check("the result's size survives", restored?.resultSize?.height === 1152);
check("the creation id survives", restored?.creationId === complete.creationId);

check("an explicitly empty selection stays empty", (() => {
  const other = memoryStorage();
  saveWorkspaceSnapshot(other, key, { selection: {} }, RATIOS);
  const value = loadWorkspaceSnapshot(other, key, RATIOS);
  return value && value.selection && Object.keys(value.selection).length === 0;
})());

check("no pick yet stays null, so saved preferences can apply", (() => {
  const other = memoryStorage();
  saveWorkspaceSnapshot(other, key, { selection: null }, RATIOS);
  return loadWorkspaceSnapshot(other, key, RATIOS)?.selection === null;
})());

check("unknown options are dropped rather than trusted", (() => {
  const value = sanitizeWorkspaceSnapshot({
    version: 1,
    selection: { wings: { type: "angel" } },
    gender: "female",
  }, RATIOS);
  return value.selection === null && value.gender === "female";
})());

check("a non-image photo value is refused", (() => {
  const value = sanitizeWorkspaceSnapshot({ version: 1, inputImage: "javascript:alert(1)" }, RATIOS);
  return value.inputImage === "";
})());

check("an external result address is refused", (() => {
  const value = sanitizeWorkspaceSnapshot({ version: 1, resultImageUrl: "https://elsewhere.example/x.jpg" }, RATIOS);
  return value.resultImageUrl === "";
})());

check("an unsupported ratio falls back to Auto", (() => {
  const value = sanitizeWorkspaceSnapshot({ version: 1, aspectRatio: "4:5" }, RATIOS);
  return value.aspectRatio === "";
})());

check("an invalid size is dropped", (() => {
  const value = sanitizeWorkspaceSnapshot({ version: 1, sourceSize: { width: -2, height: 100 } }, RATIOS);
  return value.sourceSize === null;
})());

check("the free text is capped", (() => {
  const value = sanitizeWorkspaceSnapshot({ version: 1, customPrompt: "x".repeat(700) }, RATIOS);
  return value.customPrompt.length === 500;
})());

check("damaged JSON does not break the Studio", (() => {
  const other = memoryStorage();
  other.setItem(key, "{not-json");
  return loadWorkspaceSnapshot(other, key, RATIOS) === null;
})());

check("an obsolete snapshot version is ignored", (() => {
  const other = memoryStorage();
  other.setItem(key, JSON.stringify({ version: 0, gender: "male" }));
  return loadWorkspaceSnapshot(other, key, RATIOS) === null;
})());

check("blocked storage reads do not throw", loadWorkspaceSnapshot(null, key, RATIOS) === null);
check("blocked storage writes do not throw", saveWorkspaceSnapshot(null, key, complete, RATIOS) === false);
check("a full storage quota does not break the Studio", (() => {
  const full = {
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  return saveWorkspaceSnapshot(full, key, complete, RATIOS) === false;
})());

check("each account has its own workspace key",
  workspaceStorageKey("user_1") !== workspaceStorageKey("user_2"));
check("a signed-out workspace has its own key",
  workspaceStorageKey(null) !== workspaceStorageKey("user_1"));
check("the blank snapshot is genuinely blank", (() => {
  const blank = emptyWorkspaceSnapshot();
  return blank.inputImage === "" && blank.selection === null && blank.resultImageUrl === "";
})());

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
