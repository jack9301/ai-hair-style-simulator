/**
 * Where a generation's picture can be fetched.
 *
 * The picture is stored in the database as a base64 data: URL, which is the
 * wrong shape for a list: a gallery of twenty generations was a single
 * response carrying twenty base64 images, and it took the better part of a
 * minute to arrive. The list now carries the metadata, and the picture is
 * fetched on its own — by the browser, in parallel, and kept after the first
 * time because the picture for a generation never changes.
 *
 * A row has two pictures: the finished one (the default) and the original
 * photo (`source: "input"`). The original gets the same treatment for the
 * same reason — the detail view shows it at full size, and carrying it
 * inside the row's JSON made the view wait for megabytes before it could
 * show anything.
 *
 * This module has no imports on purpose: the browser and the server both
 * use it, and the URL has to be the same string on both sides.
 */
export function creationImageUrl(id, source) {
  const url = `/api/creations/image?id=${encodeURIComponent(id)}`;
  // The finished picture is the default, so the URLs that are already out
  // there keep meaning what they meant. Only the original photo needs saying.
  return source === "input" ? `${url}&source=input` : url;
}
