"use client";

import { formatNumber } from "./ui";

/**
 * A ranked horizontal bar breakdown.
 *
 * Horizontal bars rather than a pie or a donut: they compare magnitudes
 * properly, and they survive a label like "platinum blonde" without
 * truncating it. Sorted descending, because the question this answers is
 * "what did I spend the most on".
 *
 * One series, so one colour for every bar. A darker-where-bigger ramp would
 * double-encode the bar length as hue and burn the only free channel on
 * information the chart already shows.
 *
 * The bars are elements rather than SVG: a scaled viewBox stretches the
 * rounded end of a bar, and a bar with a stretched corner looks broken.
 */

const BAR_HEIGHT = 12;

export default function BreakdownBars({ items = [], emptyLabel = "Nothing yet." }) {
  if (!items.length) {
    return <p className="text-[11px] text-secondary-text py-4">{emptyLabel}</p>;
  }

  const max = Math.max(...items.map((item) => item.credits), 1);

  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.name} className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[11px] font-bold text-primary-text truncate">
              {item.name}
            </span>
            <span
              className="text-[11px] text-secondary-text shrink-0"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatNumber(item.credits)} credits
              {item.count > 1 ? ` · ${item.count} looks` : ""}
            </span>
          </div>
          <div
            className="w-full bg-bg-page/60"
            style={{ height: BAR_HEIGHT }}
            role="img"
            aria-label={`${item.name}: ${formatNumber(item.credits)} credits`}
          >
            <div
              className="h-full bg-primary"
              style={{
                width: `${Math.max(2, (item.credits / max) * 100)}%`,
                // The data end is rounded; the baseline it grows from is not.
                borderRadius: "0 4px 4px 0",
                opacity: 0.85,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
