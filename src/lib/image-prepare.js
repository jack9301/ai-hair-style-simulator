// Preparing a picked image for the AI provider.
//
// Browser-only: this module uses Canvas and the File API. It must never be
// imported by a server module.
//
// The provider takes JPEG and PNG only, and a phone photo is easily several
// megabytes — which would mean megabytes of base64 in every request body and
// in every database row. Decoding and re-encoding in the browser fixes both
// problems at once: the file is always a JPEG, and never bigger than it needs
// to be.
//
// It also fixes a third one: the picture never has to travel to the server
// and back. The browser can make the data: URL itself, in a moment, rather
// than uploading several megabytes for the server to encode and send back.

/**
 * Longest edge we keep. Big enough for a face, small enough that the
 * base64 payload stays reasonable.
 */
const MAX_EDGE = 1024;

/** JPEG quality. Above ~0.9 the file gets much bigger for no visible gain. */
const JPEG_QUALITY = 0.92;

/**
 * A JPEG this size or smaller, and already within the edge limit, is passed
 * through untouched rather than decoded and re-encoded for nothing.
 *
 * The limit used to be two megabytes, and it was on the file size alone — so
 * a twelve-megapixel photo was handed to the provider and written into the
 * database exactly as it was picked, nearly three megabytes of base64 each
 * time. The provider scales the reference down anyway and the gallery shows
 * it in a small box, so the long edge is the limit that matters.
 */
const MAX_PASSTHROUGH_BYTES = 400 * 1024;

/**
 * The largest file we will even try to open.
 *
 * Past this the browser is being asked to decode more pixels than it has any
 * reason to, and the picture is not going to be usable anyway.
 */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

/**
 * The types we accept from the file picker.
 *
 * The provider takes JPEG and PNG only. Anything else — a HEIC straight off a
 * phone, a WEBP, a GIF — is converted to a JPEG in the browser.
 */
export const ACCEPTED_SOURCE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/gif",
];

/** Decode a file into an <img> element. */
function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(
        new Error(
          "This image could not be read. Please upload a JPEG or PNG image."
        )
      );
    };
    img.src = url;
  });
}

/**
 * Turn a picked image into a JPEG small enough to send and acceptable to
 * the provider.
 *
 * Returns a File. Throws with a message worth showing to the user when the
 * browser cannot decode what they picked — a HEIC photo in a browser that
 * does not understand HEIC, for instance.
 */
export async function prepareImageForUpload(file) {
  const type = (file.type || "").toLowerCase();

  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error(
      "This photo is too large to use. Please pick a smaller one."
    );
  }

  // The dimensions are needed either way — to decide whether the picture has
  // to be scaled down, and to draw it — so the file is opened once, here.
  const img = await loadImageElement(file);

  const sourceWidth = img.naturalWidth || img.width;
  const sourceHeight = img.naturalHeight || img.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error("This image could not be read. Please try a different photo.");
  }

  // A picture that is already small enough is left alone: re-encoding it
  // would cost quality for nothing.
  if (
    type === "image/jpeg" &&
    Math.max(sourceWidth, sourceHeight) <= MAX_EDGE &&
    file.size <= MAX_PASSTHROUGH_BYTES
  ) {
    return file;
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("This browser cannot prepare the image for upload.");
  }

  // JPEG has no transparency channel. Without this, a PNG with a transparent
  // background comes out with black patches where the transparency was.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
  );
  if (!blob) {
    throw new Error("This image could not be converted. Please try a different photo.");
  }

  const name = file.name ? file.name.replace(/\.[^.]+$/, "") : "photo";
  return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
}

/**
 * Read a file into a data: URL.
 *
 * The provider takes the reference image inline as base64, so the picture has
 * to become a string. The browser already has it — turning it into one here
 * costs a moment, and sending it to the server to be encoded there and sent
 * back cost several megabytes of upload and a round trip for a string the
 * browser already had the ingredients for.
 */
export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () =>
      reject(
        new Error("This image could not be read. Please try a different photo.")
      );
    reader.readAsDataURL(file);
  });
}

/**
 * The size of an already-prepared image.
 *
 * The provider re-frames the picture to whatever ratio it is asked for, and a
 * re-frame is what loses the face: a tall photo asked for as a square is
 * cropped into a close-up, and a subject who is not in the middle of the
 * frame can be cropped out altogether. Asking for the ratio the photo
 * already has keeps the whole frame, and the face with it.
 *
 * Which ratios exist is the provider's business, so the browser sends the
 * size and the server decides. Returns null when the picture cannot be read,
 * and the server then falls back to a square.
 */
export async function detectImageSize(dataUrl) {
  try {
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    if (typeof bitmap.close === "function") bitmap.close();
    if (!size.width || !size.height) return null;
    return size;
  } catch {
    return null;
  }
}
