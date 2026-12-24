import { prisma } from "../prisma";

/**
 * Free credits a brand new account starts with.
 */
export const SIGNUP_BONUS_CREDITS = 10;

/**
 * The kinds of movement a credit balance can have.
 */
export const CREDIT_TYPES = {
  BONUS: "bonus",
  PURCHASE: "purchase",
  GENERATION: "generation",
  REFUND: "refund",
  ADJUSTMENT: "adjustment",
};

/**
 * Thrown when a debit would take the balance below zero.
 *
 * A distinct class rather than a message, because the generation route turns
 * this one error into a 402 and every other failure — a database that cannot
 * be reached, a query that timed out — into a 500. Reporting those as
 * "insufficient credits" would be a lie, and it used to be.
 */
export class InsufficientCreditsError extends Error {
  constructor(message = "Insufficient credits available") {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

/**
 * Undo a balance change that could not be recorded.
 *
 * Used when the ledger row fails to write after the balance has already
 * moved: the two have to agree, so the balance goes back.
 */
async function reverseBalance(userId, signedAmount) {
  if (signedAmount < 0) {
    await prisma.user.update({
      where: { id: userId },
      data: { credits: { increment: Math.abs(signedAmount) } },
    });
  } else {
    await prisma.user.update({
      where: { id: userId },
      data: { credits: { decrement: Math.abs(signedAmount) } },
    });
  }
}

/**
 * Move a user's credit balance, and record the move in the ledger.
 *
 * This is the only function in the app that writes `User.credits`. Anything
 * that changes a balance has to come through here, because a balance that
 * moves without a ledger row behind it cannot be explained to the user and
 * cannot be audited.
 *
 * @param {string} userId
 * @param {object} change
 * @param {number} change.amount        signed: positive credits, negative debits
 * @param {string} [change.type]        one of CREDIT_TYPES
 * @param {string} [change.note]        a human-readable label
 * @param {string} [change.reference]   the idempotency key
 * @param {number} [change.amountPaid]  cents, for purchases
 * @param {string} [change.currency]    for purchases
 * @param {boolean} [change.allowNegative]
 *        let the balance go below zero. Off by default: a debit that cannot
 *        be paid for must not happen. A refund is the opposite case — the
 *        money has gone back to Stripe, so the credits are gone whether or
 *        not the customer has spent them since.
 */
export async function applyCreditChange(
  userId,
  { amount, type, note, reference, amountPaid, currency, allowNegative } = {}
) {
  const signed = Math.trunc(Number(amount) || 0);
  if (signed === 0) {
    return { applied: false, amount: 0, transaction: null };
  }

  // 1. Idempotency guard.
  //
  // A reference identifies one real event — a Stripe checkout session, a
  // generation, a refund. If the ledger already holds it, the event has
  // already been paid for and must not be paid for again.
  if (reference) {
    const existing = await prisma.creditTransaction.findUnique({
      where: { reference },
      select: { id: true },
    });
    if (existing) {
      return { applied: false, duplicate: true, amount: 0, transaction: null };
    }
  }

  // 2. Apply the balance change as one atomic statement.
  if (signed < 0) {
    const magnitude = Math.abs(signed);

    if (allowNegative) {
      // Taking credits back. The balance is allowed to go below zero,
      // because the money has already gone back to Stripe and pretending
      // otherwise would be free credits for the customer.
      await prisma.user.update({
        where: { id: userId },
        data: { credits: { decrement: magnitude } },
      });
    } else {
      // The condition and the decrement have to be the same statement.
      //
      // The old code read the balance, compared it in JavaScript and then
      // decremented it — so two generations started at the same time could
      // both see enough credits and both take them, leaving the account in
      // the negative. `Math.abs` matters here: `amount` is signed, so
      // `credits: { gte: amount }` would compare the balance against a
      // negative number, which is true of every account, and the guard would
      // never fire.
      const { count } = await prisma.user.updateMany({
        where: { id: userId, credits: { gte: magnitude } },
        data: { credits: { decrement: magnitude } },
      });

      if (count === 0) {
        throw new InsufficientCreditsError();
      }
    }
  } else {
    await prisma.user.update({
      where: { id: userId },
      data: { credits: { increment: signed } },
    });
  }

  // 3. Record it in the ledger.
  try {
    const transaction = await prisma.creditTransaction.create({
      data: {
        userId,
        amount: signed,
        type: type || CREDIT_TYPES.ADJUSTMENT,
        note: note ?? null,
        reference: reference ?? null,
        amountPaid: amountPaid ?? null,
        currency: currency ?? null,
      },
    });
    return { applied: true, amount: signed, transaction };
  } catch (err) {
    // The balance has moved but the ledger row did not land. Undo the
    // movement so the two cannot disagree.
    try {
      await reverseBalance(userId, signed);
    } catch (reverseErr) {
      console.error(
        "[credits] the ledger write failed AND the balance could not be put back — " +
          "this account's balance is now out of step with its ledger.",
        reverseErr
      );
    }

    // P2002 = the unique reference was taken. That is the backstop for a
    // duplicate that slipped past the guard above.
    if (err?.code === "P2002") {
      return { applied: false, duplicate: true, amount: 0, transaction: null };
    }
    throw err;
  }
}

/**
 * Give the credits back for a generation, exactly once.
 *
 * Every path that can end a generation without a picture comes through here —
 * the provider failed, the request was killed by the platform's timeout, the
 * row went stale — and all of them use the same reference. The first to run
 * pays out; the rest find the reference already taken and do nothing.
 *
 * The amount comes from the charge that was recorded, not from a column on
 * the generation row, so a generation that was never charged is never
 * refunded.
 */
export async function refundGeneration(userId, creationId) {
  const charge = await prisma.creditTransaction.findUnique({
    where: { reference: `gen:${creationId}` },
    select: { amount: true },
  });

  if (!charge || charge.amount >= 0) {
    // Nothing was charged, so there is nothing to give back.
    return { refunded: false, amount: 0 };
  }

  const result = await applyCreditChange(userId, {
    amount: Math.abs(charge.amount),
    type: CREDIT_TYPES.REFUND,
    note: "Generation failed — credits returned",
    reference: `refund:${creationId}`,
  });

  return {
    refunded: result.applied,
    amount: result.applied ? Math.abs(charge.amount) : 0,
  };
}

/** The user's current credit balance. */
export async function getCredits(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { credits: true },
  });
  return user ? user.credits : 0;
}

/**
 * Add credits to an account.
 *
 * A thin wrapper over `applyCreditChange` — kept so that call sites read as
 * what they mean.
 */
export async function addCredits(userId, amount, options = {}) {
  return applyCreditChange(userId, {
    ...options,
    amount: Math.abs(Math.trunc(Number(amount) || 0)),
    type: options.type || CREDIT_TYPES.BONUS,
  });
}

/**
 * Take credits from an account.
 *
 * Throws `InsufficientCreditsError` when the balance would go negative.
 */
export async function deductCredits(userId, amount, options = {}) {
  return applyCreditChange(userId, {
    ...options,
    amount: -Math.abs(Math.trunc(Number(amount) || 0)),
    type: options.type || CREDIT_TYPES.GENERATION,
  });
}

export const UserService = {
  SIGNUP_BONUS_CREDITS,
  CREDIT_TYPES,
  InsufficientCreditsError,
  getCredits,
  applyCreditChange,
  refundGeneration,
  addCredits,
  deductCredits,
};
