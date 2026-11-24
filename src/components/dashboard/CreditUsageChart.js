"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * The credit usage chart.
 *
 * Two plots stacked over one shared x-axis: the credits used in each bucket
 * as bars, and the credit balance over the same window as a line with a wash
 * under it. They are two separate plots rather than one plot with two
 * scales — two y-scales on one plot invent a correlation that is not in the
 * data, and the two measures here (credits used per bucket, and the balance)
 * have nothing to do with each other in magnitude.
 *
 * The chart is hand-rolled SVG. No library, because a library would decide
 * the colours and this page has a palette of its own that the user's chosen
 * theme changes.
 *
 * Sizes are real pixels rather than a scaled viewBox: the viewBox approach
 * makes an 11px axis label render at 15px on a wide screen and the stroke
 * weights drift with it.
 */

const CAPTION_BAND = 16;
const PLOT_ONE_HEIGHT = 96;
const PLOT_GAP = 30;
const PLOT_TWO_HEIGHT = 82;
const X_AXIS_HEIGHT = 26;
const TOTAL_HEIGHT =
  CAPTION_BAND + PLOT_ONE_HEIGHT + PLOT_GAP + PLOT_TWO_HEIGHT + X_AXIS_HEIGHT;

const PADDING_LEFT = 48;
const PADDING_RIGHT = 52;

/** The tallest a bar may be, however wide the screen is. */
const MAX_BAR_WIDTH = 24;

/** The gap between two adjacent bars, in the surface colour. */
const BAR_GAP = 2;

/** The rounded end of a bar, at the data end only. */
const BAR_RADIUS = 4;

/**
 * A round step for an axis: 1, 2 or 5 times a power of ten.
 *
 * The classic tell of an amateur chart is an axis that ends at the raw
 * maximum — 37, 61, 88 — so the steps are always round numbers.
 */
function niceStep(rawStep) {
  if (!(rawStep > 0)) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  if (normalized <= 1) return magnitude;
  if (normalized <= 2) return magnitude * 2;
  if (normalized <= 5) return magnitude * 5;
  return magnitude * 10;
}

/** An axis from zero to a round maximum, with its gridlines. */
function scaleFromZero(max, tickCount = 4) {
  if (!(max > 0)) {
    // A chart of nothing still needs an axis to sit on.
    return { max: 1, ticks: [0, 1] };
  }
  const step = niceStep(max / tickCount);
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let value = 0; value <= top + step / 2; value += step) {
    ticks.push(Math.round(value * 1000) / 1000);
  }
  return { max: top, ticks };
}

/**
 * An axis that fits a range which does not include zero.
 *
 * The balance line does not start at zero — a balance of 900 to 1,100 drawn
 * on a zero-based axis would be a flat line that says nothing.
 */
function scaleAround(values, tickCount = 3) {
  let min = Math.min(...values);
  let max = Math.max(...values);

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1, ticks: [0, 1] };
  }

  if (min === max) {
    const pad = Math.max(1, Math.abs(min) * 0.1);
    min -= pad;
    max += pad;
  } else {
    const span = max - min;
    min -= span * 0.12;
    max += span * 0.12;
  }

  const step = niceStep((max - min) / tickCount);
  const bottom = Math.floor(min / step) * step;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let value = bottom; value <= top + step / 2; value += step) {
    ticks.push(Math.round(value * 1000) / 1000);
  }
  return { min: bottom, max: top, ticks };
}

/** An axis label: full numbers under 10,000, compact above. */
function formatTick(value) {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) {
    return `${Math.round(value / 100_000) / 10}M`;
  }
  if (absolute >= 10_000) {
    return `${Math.round(value / 1000)}K`;
  }
  return new Intl.NumberFormat("en-US").format(value);
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(value ?? 0));
}

/**
 * A bar with its data end rounded and its baseline square.
 *
 * The rounding is at the top only, because the bottom of a bar is the
 * baseline it grows from — rounding that would detach it from the axis.
 */
function barPath(x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  if (height <= 0) return "";
  return [
    `M ${x} ${y + height}`,
    `L ${x} ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `L ${x + width - r} ${y}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `L ${x + width} ${y + height}`,
    "Z",
  ].join(" ");
}

export default function CreditUsageChart({
  series = [],
  unit = "day",
  timeZone = "UTC",
  loading = false,
}) {
  const containerRef = useRef(null);
  const [width, setWidth] = useState(760);
  const [hoverIndex, setHoverIndex] = useState(null);
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, "");

  // Real pixel sizing. The chart is measured rather than scaled, so the
  // type and the stroke weights stay the size they were written at.
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return undefined;

    const measure = () => {
      const next = node.getBoundingClientRect().width;
      if (next > 0) setWidth(next);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const plotWidth = Math.max(140, width - PADDING_LEFT - PADDING_RIGHT);
  const bandWidth = series.length > 0 ? plotWidth / series.length : plotWidth;

  const spendScale = useMemo(
    () => scaleFromZero(Math.max(0, ...series.map((point) => point.netSpent || 0))),
    [series]
  );

  const balanceScale = useMemo(
    () => scaleAround(series.map((point) => point.balance)),
    [series]
  );

  const plotOneTop = CAPTION_BAND;
  const plotOneBottom = plotOneTop + PLOT_ONE_HEIGHT;
  const plotTwoTop = plotOneBottom + PLOT_GAP;
  const plotTwoBottom = plotTwoTop + PLOT_TWO_HEIGHT;

  const ySpend = (value) =>
    plotOneBottom - (Math.max(0, value) / spendScale.max) * PLOT_ONE_HEIGHT;

  const yBalance = (value) =>
    plotTwoBottom -
    ((value - balanceScale.min) / (balanceScale.max - balanceScale.min || 1)) *
      PLOT_TWO_HEIGHT;

  // The bar geometry. The bars are centred in their band and never fill it:
  // the leftover is air, and two touching bars are separated by a gap in the
  // surface colour rather than by a stroke drawn around them.
  const bars = series.map((point, index) => {
    const bandX = PADDING_LEFT + index * bandWidth;
    const barWidth = Math.max(1, Math.min(MAX_BAR_WIDTH, bandWidth - BAR_GAP));
    const x = bandX + (bandWidth - barWidth) / 2;
    const value = point.netSpent || 0;
    const y = ySpend(value);
    const barHeight = plotOneBottom - y;
    return {
      x,
      barWidth,
      // A bucket with no spend still gets a stub, so the axis reads as a
      // continuous period rather than a series of gaps.
      height: value > 0 ? Math.max(2, barHeight) : 2,
      y: value > 0 ? y : plotOneBottom - 2,
      value,
      index,
    };
  });

  // The balance line and the wash under it.
  const balancePoints = series.map((point, index) => ({
    x: PADDING_LEFT + index * bandWidth + bandWidth / 2,
    y: yBalance(point.balance),
    value: point.balance,
    index,
  }));

  const linePath = balancePoints
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  const areaPath =
    balancePoints.length > 0
      ? `${linePath} L ${balancePoints[balancePoints.length - 1].x} ${plotTwoBottom} L ${balancePoints[0].x} ${plotTwoBottom} Z`
      : "";

  // At most ten ticks on the x-axis. Ninety `<text>` nodes is unreadable.
  const labelStride = Math.max(1, Math.ceil(series.length / 10));

  const hovered = hoverIndex !== null ? series[hoverIndex] : null;
  const hoveredX =
    hoverIndex !== null
      ? PADDING_LEFT + hoverIndex * bandWidth + bandWidth / 2
      : 0;

  const totalSpent = series.reduce((sum, point) => sum + (point.netSpent || 0), 0);

  const summary = `Net credits used and credit balance over the selected period, in ${timeZone}. ${formatNumber(
    totalSpent
  )} credits used across ${series.length} ${unit}${series.length === 1 ? "" : "s"}.`;

  if (loading) {
    return (
      <div
        className="flex items-end gap-1 px-1"
        style={{ height: TOTAL_HEIGHT }}
        aria-hidden="true"
      >
        {Array.from({ length: 24 }).map((_, index) => (
          <div
            key={index}
            className="flex-1 rounded-t bg-bg-page/80 border border-divider/30"
            style={{ height: `${20 + ((index * 37) % 70)}%` }}
          />
        ))}
      </div>
    );
  }

  // A single bucket is not a chart — it is a number. The stat tile is the
  // honest form for it.
  if (series.length <= 1) {
    const point = series[0];
    return (
      <div className="py-8">
        <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
          Net credits used
        </div>
        <div className="text-4xl font-black text-primary-text mt-1">
          {formatNumber(point?.netSpent || 0)}
        </div>
        <div className="text-[11px] text-secondary-text mt-2">
          {point ? `${point.fullLabel} · balance ${formatNumber(point.balance)}` : "—"}
        </div>
      </div>
    );
  }

  return (
    <div className="relative" ref={containerRef}>
      <svg
        width={width}
        height={TOTAL_HEIGHT}
        viewBox={`0 0 ${width} ${TOTAL_HEIGHT}`}
        role="img"
        aria-label={summary}
        className="block overflow-visible"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left;
          const index = Math.floor((x - PADDING_LEFT) / bandWidth);
          setHoverIndex(index >= 0 && index < series.length ? index : null);
        }}
        onPointerLeave={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* ── Plot one: the credits used in each bucket ─────────────────── */}
        <text
          x={PADDING_LEFT}
          y={11}
          fill="var(--color-secondary-text)"
          fontSize="10"
          fontWeight="700"
          letterSpacing="0.06em"
        >
          NET CREDITS USED
        </text>

        {spendScale.ticks.map((tick) => {
          const y = ySpend(tick);
          return (
            <g key={`spend-${tick}`}>
              <line
                x1={PADDING_LEFT}
                x2={width - PADDING_RIGHT}
                y1={y}
                y2={y}
                stroke="var(--color-divider)"
                strokeWidth="1"
                opacity={tick === 0 ? 0.9 : 0.35}
              />
              <text
                x={PADDING_LEFT - 8}
                y={y + 3}
                textAnchor="end"
                fill="var(--color-secondary-text)"
                fontSize="10"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatTick(tick)}
              </text>
            </g>
          );
        })}

        {bars.map((bar) => (
          <path
            key={bar.index}
            d={barPath(bar.x, bar.y, bar.barWidth, bar.height, BAR_RADIUS)}
            fill="var(--color-primary)"
            fillOpacity="0.85"
          />
        ))}

        {/* ── Plot two: the balance over the same window ────────────────── */}
        <text
          x={width - PADDING_RIGHT}
          y={plotOneBottom + 18}
          textAnchor="end"
          fill="var(--color-secondary-text)"
          fontSize="10"
          fontWeight="700"
          letterSpacing="0.06em"
        >
          CREDIT BALANCE
        </text>

        {balanceScale.ticks.map((tick) => {
          const y = yBalance(tick);
          return (
            <g key={`balance-${tick}`}>
              <line
                x1={PADDING_LEFT}
                x2={width - PADDING_RIGHT}
                y1={y}
                y2={y}
                stroke="var(--color-divider)"
                strokeWidth="1"
                opacity="0.35"
              />
              <text
                x={width - PADDING_RIGHT + 8}
                y={y + 3}
                textAnchor="start"
                fill="var(--color-secondary-text)"
                fontSize="10"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatTick(tick)}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* The end marker on the balance line, with a ring in the surface
            colour so it stays legible where it crosses the grid. */}
        {balancePoints.length > 0 && (
          <circle
            cx={balancePoints[balancePoints.length - 1].x}
            cy={balancePoints[balancePoints.length - 1].y}
            r="4"
            fill="var(--color-primary)"
            stroke="var(--color-bg-card)"
            strokeWidth="2"
          />
        )}

        {/* ── The crosshair ─────────────────────────────────────────────── */}
        {hovered && (
          <line
            x1={hoveredX}
            x2={hoveredX}
            y1={plotOneTop}
            y2={plotTwoBottom}
            stroke="var(--color-secondary-text)"
            strokeWidth="1"
            opacity="0.5"
          />
        )}

        {/* ── The shared x-axis ─────────────────────────────────────────── */}
        {series.map((point, index) =>
          index % labelStride === 0 ? (
            <text
              key={point.key}
              x={PADDING_LEFT + index * bandWidth + bandWidth / 2}
              y={plotTwoBottom + 17}
              textAnchor="middle"
              fill="var(--color-secondary-text)"
              fontSize="10"
            >
              {point.label}
            </text>
          ) : null
        )}
      </svg>

      {/* The tooltip is a positioned element rather than SVG text, so it can
          wrap and be styled like the rest of the page. */}
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 bg-bg-card border border-divider rounded-lg shadow-xl px-3 py-2 text-[11px] min-w-[150px]"
          style={{
            left: `${Math.min(Math.max(hoveredX - 75, 0), Math.max(width - 160, 0))}px`,
            top: `${Math.max(plotOneTop - 4, 0)}px`,
          }}
        >
          <div className="font-bold text-primary-text">{hovered.fullLabel}</div>
          <div className="flex justify-between gap-4 mt-1 text-secondary-text">
            <span>Credits used</span>
            <span className="font-bold text-primary-text">
              {formatNumber(hovered.netSpent || 0)}
            </span>
          </div>
          <div className="flex justify-between gap-4 text-secondary-text">
            <span>Generations</span>
            <span className="font-bold text-primary-text">
              {formatNumber(hovered.generations || 0)}
            </span>
          </div>
          <div className="flex justify-between gap-4 text-secondary-text">
            <span>Balance</span>
            <span className="font-bold text-primary-text">
              {formatNumber(hovered.balance)}
            </span>
          </div>
        </div>
      )}

      {/* Every value in the chart is also readable as a table — a tooltip
          must never be the only way to get at a number. */}
      <details className="mt-4">
        <summary className="text-[11px] font-semibold text-secondary-text cursor-pointer hover:text-primary-text">
          View as table
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[11px]">
            <caption className="sr-only">
              Credits used and balance for each {unit}, in {timeZone}
            </caption>
            <thead>
              <tr className="text-left text-secondary-text">
                <th scope="col" className="py-1.5 pr-3 font-bold">
                  Period
                </th>
                <th scope="col" className="py-1.5 pr-3 font-bold text-right">
                  Credits used
                </th>
                <th scope="col" className="py-1.5 pr-3 font-bold text-right">
                  Generations
                </th>
                <th scope="col" className="py-1.5 font-bold text-right">
                  Balance
                </th>
              </tr>
            </thead>
            <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
              {series.map((point) => (
                <tr key={point.key} className="border-t border-divider/40">
                  <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                    {point.fullLabel}
                  </th>
                  <td className="py-1.5 pr-3 text-right">
                    {formatNumber(point.netSpent || 0)}
                  </td>
                  <td className="py-1.5 pr-3 text-right">
                    {formatNumber(point.generations || 0)}
                  </td>
                  <td className="py-1.5 text-right">{formatNumber(point.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
