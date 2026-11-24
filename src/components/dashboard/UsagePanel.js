"use client";

import { useEffect, useMemo, useState } from "react";
import { FiBarChart2, FiClock } from "react-icons/fi";
import CreditUsageChart from "./CreditUsageChart";
import BreakdownBars from "./BreakdownBars";
import {
  Card,
  CardHeading,
  EmptyState,
  PanelLoading,
  SegmentedControl,
  formatNumber,
} from "./ui";

const RANGE_OPTIONS = [
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "90d", label: "3 months" },
  { id: "all", label: "All" },
];

/**
 * The browser's own timezone.
 *
 * The server buckets by it, so "Tuesday" means Tuesday where the user is
 * rather than Tuesday in UTC. It is read when the request is made rather
 * than held in state: the request only ever happens in the browser, so
 * there is no server-rendered timezone to disagree with, and no flash of
 * the wrong zone while the session settles.
 */
function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * The Usage tab: where the credits went.
 *
 * The range picker sits in one row above everything it scopes, so the chart
 * and the two breakdowns always describe the same slice.
 *
 * The loading and refetching flags are *derived*, not stored. "Loading" is
 * simply "there is nothing to show yet", and "refetching" is "the data on
 * screen is not the range that was asked for". Storing them would mean two
 * more state variables that have to be kept in step with the request, and
 * every one of them is a chance for the panel to show a skeleton over data
 * it already has.
 */
export default function UsagePanel() {
  const [range, setRange] = useState("30d");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const res = await fetch(
          `/api/user/usage?range=${encodeURIComponent(range)}&tz=${encodeURIComponent(browserTimeZone())}`
        );
        if (!res.ok) throw new Error("Could not load your usage.");
        const body = await res.json();
        if (cancelled) return;
        setData(body);
        setError("");
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Could not load your usage.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [range]);

  const loading = !data && !error;

  // The data on screen belongs to a different range than the one that was
  // asked for — a request is in flight and the old chart is still showing.
  const refetching = Boolean(data) && data.range !== range;

  const hasActivity = useMemo(
    () => (data?.totals?.entries || 0) > 0,
    [data]
  );

  return (
    <div className="space-y-6">
      {/* One filter row, above everything it scopes. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          options={RANGE_OPTIONS}
          value={range}
          onChange={setRange}
        />
        <div className="flex items-center gap-1.5 text-[11px] text-secondary-text">
          <FiClock className="text-[10px]" />
          Bucketed in {data?.timeZone || "your local time"}
        </div>
      </div>

      {error && (
        <Card>
          <EmptyState
            icon={FiBarChart2}
            title="Could not load your usage"
            description={error}
          />
        </Card>
      )}

      {!error && (
        <Card className={refetching ? "opacity-60 transition-opacity" : "transition-opacity"}>
          <CardHeading
            title={
              data
                ? `Net credits used and balance · ${data.rangeLabel}`
                : "Net credits used and balance"
            }
            description={
              data
                ? `The credits taken in each ${data.unitLabel}, and what was left at the end of it.`
                : undefined
            }
          />
          {loading ? (
            <PanelLoading label="Loading your usage" />
          ) : (
            <CreditUsageChart
              series={data?.series || []}
              unit={data?.unit || "day"}
              timeZone={data?.timeZone || browserTimeZone()}
              loading={refetching && !data}
            />
          )}
        </Card>
      )}

      {!loading && !error && data && !hasActivity && (
        <Card>
          <EmptyState
            icon={FiBarChart2}
            title="No credit activity in this period"
            description="Try a longer range, or generate a hairstyle and it will show up here."
          />
        </Card>
      )}

      {!loading && !error && data && hasActivity && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeading
                title="Credits by hairstyle"
                description={`What your ${data.unitLabel}s were spent on.`}
              />
              <BreakdownBars
                items={data.breakdowns?.byStyle || []}
                emptyLabel="No hairstyles in this period."
              />
            </Card>

            <Card>
              <CardHeading
                title="Credits by hair colour"
                description={`What your ${data.unitLabel}s were spent on.`}
              />
              <BreakdownBars
                items={data.breakdowns?.byColor || []}
                emptyLabel="No hairstyles in this period."
              />
            </Card>
          </div>

          <Card>
            <CardHeading title="Totals for this period" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
                  Credits used
                </div>
                <div className="text-xl font-black text-primary-text mt-1">
                  {formatNumber(data.totals.netSpent)}
                </div>
                <div className="text-[10px] text-secondary-text mt-1">
                  Net of refunds
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
                  Credits added
                </div>
                <div className="text-xl font-black text-emerald-400 mt-1">
                  {formatNumber(data.totals.added)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
                  Generations
                </div>
                <div className="text-xl font-black text-primary-text mt-1">
                  {formatNumber(data.totals.generations)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
                  Balance
                </div>
                <div className="text-xl font-black text-primary-text mt-1">
                  {formatNumber(data.balance)}
                </div>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
