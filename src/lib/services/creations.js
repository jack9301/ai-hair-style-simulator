import { prisma } from "../prisma";
import { refundGeneration } from "./user";

/**
 * How long a creation may stay unfinished before we call it failed.
 *
 * A creation is "processing" while the browser is still asking for it, and
 * "running" while an attempt is making the picture. A row that is still in
 * either state long after that means the request died half-way through —
 * the platform killed the function at its timeout, say — and it would
 * otherwise stay unfinished for ever, with the gallery spinning on it and
 * the credits already spent.
 */
export const PROCESSING_TIMEOUT_MS = 15 * 60 * 1000;

/** The states a creation can be left in when a request dies mid-flight. */
export const UNFINISHED_STATUSES = ["processing", "running"];

/**
 * True when a creation has been unfinished for too long to still be real.
 *
 * The age is measured from the row's own creation time, which is the moment
 * the generation was created.
 */
export function isStale(creation) {
  if (!UNFINISHED_STATUSES.includes(creation.status)) return false;
  const started = creation.createTime ? new Date(creation.createTime).getTime() : 0;
  return Date.now() - started > PROCESSING_TIMEOUT_MS;
}

/**
 * Retire one stuck creation and give the credits back.
 *
 * The update is conditional on the row still being unfinished, so when two
 * requests race — the gallery and the dashboard both sweeping — only the
 * one that actually retired the row refunds it, and the refund itself is
 * idempotent anyway.
 *
 * Returns whether this call was the one that retired the row.
 */
export async function retireStaleCreation(creation) {
  const { count } = await prisma.hairStyle.updateMany({
    where: { id: creation.id, status: { in: UNFINISHED_STATUSES } },
    data: { status: "failed", creditCost: 0 },
  });

  if (count !== 1) return false;

  await refundGeneration(creation.userId, creation.id);
  return true;
}

/**
 * Retire every stuck creation on an account.
 *
 * This is what makes the refund happen on its own. The obvious place to look
 * for a stuck generation is the gallery, but a user who never opens it — or
 * who opens the dashboard instead, which is where they go to see their
 * balance — would keep the credits they were charged for a picture that
 * never arrived. So the sweep also runs when the account is read.
 *
 * The cost is one indexed query on a status that is almost always empty.
 */
export async function retireStaleCreations(userId) {
  if (!userId) return 0;

  const cutoff = new Date(Date.now() - PROCESSING_TIMEOUT_MS);

  const stale = await prisma.hairStyle.findMany({
    where: { userId, status: { in: UNFINISHED_STATUSES }, createTime: { lt: cutoff } },
    select: { id: true, userId: true, status: true, createTime: true },
  });

  let retired = 0;
  for (const creation of stale) {
    if (await retireStaleCreation(creation)) retired += 1;
  }

  return retired;
}
