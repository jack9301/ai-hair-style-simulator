// The Studio's working state, kept for the lifetime of one browser tab.
//
// This module is safe to import from the browser and from tests: it touches
// no storage of its own. The caller passes `window.sessionStorage` (or a test
// double), which also means a server render never touches `window`.
//
// Session storage is deliberate. The requirement is to keep the photo and
// the picks when the user visits another page and comes back, not to leave a
// portrait on the machine indefinitely. A separate key per account prevents
// one account's photo appearing in another account's Studio.

import { validateSelection } from "./character-prompt";

const VERSION = 1;
const MAX_IMAGE_URL_LENGTH = 15 * 1024 * 1024;
const MAX_CUSTOM_PROMPT_LENGTH = 500;

/** The key for one account's workspace in this tab. */
export function workspaceStorageKey(userId) {
  return `character-studio:workspace:v${VERSION}:${userId || "guest"}`;
}

/** A blank workspace, used when there is nothing valid to restore. */
export function emptyWorkspaceSnapshot() {
  return {
    inputImage: "",
    sourceSize: null,
    selection: null,
    customPrompt: "",
    enhanceFace: true,
    gender: "unisex",
    aspectRatio: "",
    resultImageUrl: "",
    resultSize: null,
    creationId: "",
  };
}

function validSize(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const width = Number(value.width);
  const height = Number(value.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0 || width > 100_000 || height > 100_000) return null;
  return { width, height };
}

function validInputImage(value) {
  return (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_URL_LENGTH &&
    /^data:image\/(jpeg|png);base64,/i.test(value)
  )
    ? value
    : "";
}

function validResultUrl(value) {
  // Results are served by our own account-scoped endpoint. Accepting an
  // arbitrary string here would let edited browser storage inject an address
  // into an img element.
  return typeof value === "string" && /^\/api\/creations\/image\?id=[A-Za-z0-9_-]+$/.test(value)
    ? value
    : "";
}

/**
 * Validate and normalise a stored snapshot.
 *
 * Every field is checked independently, so one obsolete option or a damaged
 * value does not throw away the whole workspace. `selection: {}` is kept as
 * an explicit empty selection; it is different from `selection: null`, which
 * means the user has not made a pick and saved preferences may apply.
 */
export function sanitizeWorkspaceSnapshot(value, ratios = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.version !== VERSION) return null;

  let selection = null;
  if (value.selection !== null && value.selection !== undefined) {
    const checked = validateSelection(value.selection);
    if (checked.ok) selection = checked.selection;
  }

  return {
    inputImage: validInputImage(value.inputImage),
    sourceSize: validSize(value.sourceSize),
    selection,
    customPrompt:
      typeof value.customPrompt === "string"
        ? value.customPrompt.slice(0, MAX_CUSTOM_PROMPT_LENGTH)
        : "",
    enhanceFace: typeof value.enhanceFace === "boolean" ? value.enhanceFace : true,
    gender: ["male", "female", "unisex"].includes(value.gender)
      ? value.gender
      : "unisex",
    aspectRatio:
      typeof value.aspectRatio === "string" && ratios.includes(value.aspectRatio)
        ? value.aspectRatio
        : "",
    resultImageUrl: validResultUrl(value.resultImageUrl),
    resultSize: validSize(value.resultSize),
    creationId:
      typeof value.creationId === "string" && /^[A-Za-z0-9_-]+$/.test(value.creationId)
        ? value.creationId
        : "",
  };
}

/** Read a snapshot, returning null for missing, blocked or damaged storage. */
export function loadWorkspaceSnapshot(storage, key, ratios = []) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return sanitizeWorkspaceSnapshot(JSON.parse(raw), ratios);
  } catch {
    return null;
  }
}

/**
 * Save a snapshot. Returns false when storage is unavailable or full; the
 * Studio keeps working either way, it simply cannot restore this visit.
 */
export function saveWorkspaceSnapshot(storage, key, snapshot, ratios = []) {
  if (!storage) return false;
  const clean = sanitizeWorkspaceSnapshot(
    { version: VERSION, ...snapshot },
    ratios
  );
  if (!clean) return false;

  try {
    storage.setItem(key, JSON.stringify({ version: VERSION, ...clean }));
    return true;
  } catch {
    return false;
  }
}
