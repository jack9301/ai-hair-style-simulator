// Bucketing timestamps into calendar periods in the user's own timezone.
//
// The dashboard's chart has to say "Tuesday" and mean Tuesday *where the
// user is*, and a day has to end at midnight local time rather than at
// midnight UTC. That makes this a calendar problem, not an arithmetic one: a
// day is not always 24 hours long, and a bucket boundary is a wall-clock
// time, not an instant.
//
// So everything here works on **civil dates** — a year, a month and a day
// with no timezone attached — because that is what a calendar bucket
// actually is. The conversion between an instant and a civil date is done
// with `Intl`, which knows about daylight saving; everything after that is
// plain arithmetic on numbers that cannot be shifted by a DST rule.
//
// Safe to import from the browser and from the server.

const CIVIL_PARTS = { year: "numeric", month: "2-digit", day: "2-digit" };

function pad(value) {
  return String(value).padStart(2, "0");
}

/**
 * The civil date an instant falls on, in a given timezone.
 *
 * `Intl` does the hard part: it applies the zone's offset *for that
 * instant*, so a day that is 23 or 25 hours long still lands on the right
 * calendar day.
 */
export function civilDate(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    ...CIVIL_PARTS,
    timeZone,
  }).formatToParts(instant);

  const value = (type) => parts.find((part) => part.type === type)?.value;

  return {
    year: Number(value("year")),
    month: Number(value("month")),
    day: Number(value("day")),
  };
}

/** A stable, sortable key for a civil date. */
export function civilKey(civil) {
  return `${civil.year}-${pad(civil.month)}-${pad(civil.day)}`;
}

/** Parse a `YYYY-MM-DD` key back into a civil date. */
export function parseCivilKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return { year, month, day };
}

/**
 * Add days to a civil date.
 *
 * The arithmetic runs in UTC on purpose: UTC has no daylight saving, so
 * adding a day always advances the calendar by exactly one day. The result
 * is a civil date, not an instant — nothing here is ever confused for one.
 */
export function addDays(civil, days) {
  const date = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  date.setUTCDate(date.getUTCDate() + days);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

/** Add months to a civil date. The day is clamped to the month's length. */
export function addMonths(civil, months) {
  const date = new Date(Date.UTC(civil.year, civil.month - 1 + months, 1));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: 1,
  };
}

/** The Monday of the week a civil date falls in. */
export function startOfWeek(civil) {
  const date = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  // getUTCDay() is 0 for Sunday; shift it so Monday is 0.
  const offset = (date.getUTCDay() + 6) % 7;
  return addDays(civil, -offset);
}

/** The first day of the month a civil date falls in. */
export function startOfMonth(civil) {
  return { year: civil.year, month: civil.month, day: 1 };
}

/**
 * The bucket key a civil date belongs to.
 *
 * - a day bucket is the date itself;
 * - a week bucket is the ISO week — the same numbering the rest of the world
 *   uses, where week 1 is the week holding the first Thursday of the year;
 * - a month bucket is the year and month.
 */
export function bucketKey(civil, unit) {
  if (unit === "week") {
    const { isoYear, isoWeek } = isoWeekOf(civil);
    return `${isoYear}-W${pad(isoWeek)}`;
  }
  if (unit === "month") {
    return `${civil.year}-${pad(civil.month)}`;
  }
  return civilKey(civil);
}

/** The first civil day a bucket covers. */
export function bucketStart(key, unit) {
  if (unit === "week") {
    const [isoYear, isoWeek] = key.split("-W");
    return isoWeekStart({ isoYear: Number(isoYear), isoWeek: Number(isoWeek) });
  }
  if (unit === "month") {
    const [year, month] = key.split("-");
    return { year: Number(year), month: Number(month), day: 1 };
  }
  return parseCivilKey(key);
}

/**
 * The ISO week number of a civil date.
 *
 * The standard definition: week 1 is the week containing the first Thursday
 * of the year, and weeks run Monday to Sunday.
 */
export function isoWeekOf(civil) {
  const date = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  const dayIndex = (date.getUTCDay() + 6) % 7;

  // The Thursday of this week decides which year the week belongs to.
  const thursday = new Date(date);
  thursday.setUTCDate(date.getUTCDate() - dayIndex + 3);
  const isoYear = thursday.getUTCFullYear();

  // January 4th is always in week 1.
  const january4 = new Date(Date.UTC(isoYear, 0, 4));
  const january4Index = (january4.getUTCDay() + 6) % 7;
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4 - january4Index + 3));

  const weeks = Math.round(
    (thursday.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60 * 1000)
  );

  return { isoYear, isoWeek: weeks + 1 };
}

/** The Monday of an ISO week. */
export function isoWeekStart({ isoYear, isoWeek }) {
  const january4 = new Date(Date.UTC(isoYear, 0, 4));
  const january4Index = (january4.getUTCDay() + 6) % 7;
  const firstMonday = new Date(Date.UTC(isoYear, 0, 4 - january4Index));
  const monday = new Date(firstMonday);
  monday.setUTCDate(firstMonday.getUTCDate() + (isoWeek - 1) * 7);
  return {
    year: monday.getUTCFullYear(),
    month: monday.getUTCMonth() + 1,
    day: monday.getUTCDate(),
  };
}

/**
 * A civil date as an instant that formats back to that same date.
 *
 * The chart's labels are drawn with `Intl` in UTC, so a civil date is
 * smuggled across as a UTC instant built from its parts. It is never treated
 * as a real moment in time — it is only ever a label.
 */
export function civilAsLabelInstant(civil) {
  return new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
}

/** The short axis label for a bucket — "Nov 7", "Nov", "Nov 3". */
export function bucketLabel(key, unit) {
  const start = bucketStart(key, unit);
  const instant = civilAsLabelInstant(start);

  if (unit === "month") {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "UTC",
    }).format(instant);
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(instant);
}

/** The long label for a bucket — used in the tooltip and the table view. */
export function bucketFullLabel(key, unit) {
  const start = bucketStart(key, unit);
  const instant = civilAsLabelInstant(start);

  if (unit === "month") {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(instant);
  }

  if (unit === "week") {
    return `Week of ${new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(instant)}`;
  }

  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(instant);
}

/**
 * Is a timezone one this app can bucket with?
 *
 * An invalid zone makes `Intl` throw, and a thrown error in a date format
 * call is a 500 for the user. The fallback is UTC, which is always valid and
 * is also the honest default: the chart's axis says which zone it used.
 */
export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The zone's offset from UTC, in milliseconds, at a given instant.
 *
 * The offset is read out of the formatted local time: the local wall clock
 * minus the instant, is the offset. It is not a constant — it changes at
 * daylight saving boundaries — so it is always asked for at the moment it
 * is needed.
 */
export function zoneOffsetMs(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);

  const value = (type) => Number(parts.find((part) => part.type === type)?.value);

  const asUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour"),
    value("minute"),
    value("second")
  );

  return asUtc - instant.getTime();
}

/**
 * The instant of midnight at the start of a civil date, in a timezone.
 *
 * This is the boundary a calendar day starts on, and it is not simply
 * "midnight UTC shifted by a fixed offset" — the offset in force at that
 * moment is the one that counts. It is worked out with one correction pass,
 * because the offset used to make the first guess and the offset actually in
 * force can differ on the day a zone changes.
 */
export function instantOfCivilMidnight(civil, timeZone) {
  const guess = Date.UTC(civil.year, civil.month - 1, civil.day);

  const firstOffset = zoneOffsetMs(new Date(guess), timeZone);
  let instant = guess - firstOffset;

  const secondOffset = zoneOffsetMs(new Date(instant), timeZone);
  if (secondOffset !== firstOffset) {
    instant = guess - secondOffset;
  }

  return new Date(instant);
}
