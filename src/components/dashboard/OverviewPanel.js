"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FiActivity, FiArrowRight, FiClock } from "react-icons/fi";
import { FaCoins } from "react-icons/fa";
import {
  Card,
  CardHeading,
  EmptyState,
  PanelLoading,
  StatTile,
  describeSignInMethod,
  describeTransaction,
  formatDate,
  formatMoney,
  formatNumber,
} from "./ui";

/**
 * The Overview: where the balance stands and where it came from.
 *
 * The numbers come from `/api/user/overview`, which reads the ledger
 * directly. The generations are queried on their own rather than through
 * `/api/creations`, which returns every row the account has.
 */
export default function OverviewPanel({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch("/api/user/overview");
        if (!res.ok) throw new Error("Could not load your overview.");
        const body = await res.json();
        if (!cancelled) setData(body);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load your overview.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <Card>
        <PanelLoading label="Loading your overview" />
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <EmptyState
          icon={FiActivity}
          title="Could not load your overview"
          description={error || "Please try again in a moment."}
        />
      </Card>
    );
  }

  const { totals, activity, recentGenerations, memberSince, signInMethod } = data;

  return (
    <div className="space-y-6">
      {/* The headline. */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Credit balance
            </div>
            <div className="text-5xl font-black text-primary-text mt-1 leading-none">
              {formatNumber(data.credits)}
            </div>
            <div className="text-[11px] text-secondary-text mt-2">
              {formatNumber(totals.generations)} hairstyles generated since{" "}
              {formatDate(memberSince)}.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.("billing")}
            className="inline-flex items-center gap-2 self-start sm:self-auto px-4 py-2.5 rounded-lg bg-primary text-primary-btn-text text-xs font-bold hover:bg-primary-hover transition-all cursor-pointer shadow-md shadow-primary/15"
          >
            <FaCoins /> Buy credits
          </button>
        </div>
      </Card>

      {/* The tiles. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          label="Credits spent"
          value={formatNumber(totals.spent)}
          hint="All time, net of refunds"
        />
        <StatTile
          label="Credits bought"
          value={formatNumber(totals.purchased)}
          hint="From credit packs"
          tone="positive"
        />
        <StatTile
          label="Credits refunded"
          value={formatNumber(totals.refunds)}
          hint="From failed generations"
        />
        <StatTile
          label="Generations"
          value={formatNumber(totals.generations)}
          hint="Finished hairstyles"
        />
      </div>

      {!data.ledgerAvailable && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 text-[11px] text-amber-300 leading-relaxed">
          The credit history has not been set up on this deployment yet, so the
          figures above are incomplete. The account owner needs to run{" "}
          <code className="font-mono">npx prisma db push</code>.
        </div>
      )}

      {data.schemaComplete === false && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 text-[11px] text-amber-300 leading-relaxed">
          This deployment&apos;s database is missing some of the columns the
          account pages use, so a few of the details below are missing too. The
          account owner needs to run{" "}
          <code className="font-mono">npx prisma db push</code>.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* The activity. */}
        <Card>
          <CardHeading
            title="Recent activity"
            description="Every credit that has moved on this account."
          />
          {activity.length === 0 ? (
            <EmptyState
              icon={FiActivity}
              title="No activity yet"
              description="Your first hairstyle will show up here."
            />
          ) : (
            <ul className="space-y-2.5">
              {activity.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-primary-text truncate">
                      {describeTransaction(row)}
                    </div>
                    <div className="text-[10px] text-secondary-text mt-0.5">
                      {formatDate(row.createdAt)}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-black ${
                      row.amount >= 0 ? "text-emerald-400" : "text-secondary-text"
                    }`}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {row.amount >= 0 ? "+" : ""}
                    {formatNumber(row.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* The recent work. */}
        <Card>
          <CardHeading
            title="Recent hairstyles"
            description="Your last few looks, newest first."
          />
          {recentGenerations.length === 0 ? (
            <EmptyState
              icon={FaCoins}
              title="No hairstyles yet"
              description="Try one in the studio and it will appear here."
              action={
                <Link
                  href="/"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-btn-text text-xs font-bold hover:bg-primary-hover transition-all cursor-pointer"
                >
                  Open the studio <FiArrowRight />
                </Link>
              }
            />
          ) : (
            <ul className="space-y-2.5">
              {recentGenerations.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-primary-text truncate">
                      {row.styleName} · {row.colorName}
                    </div>
                    <div className="text-[10px] text-secondary-text mt-0.5 flex items-center gap-1.5">
                      <FiClock className="text-[9px]" />
                      {formatDate(row.createTime)}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-bold uppercase tracking-wide ${
                      row.status === "completed"
                        ? "text-emerald-400"
                        : "text-secondary-text"
                    }`}
                  >
                    {row.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* The facts. */}
      <Card>
        <CardHeading title="Account" />
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Signed in with
            </dt>
            <dd className="text-primary-text mt-1 font-semibold capitalize">
              {describeSignInMethod(signInMethod)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Member since
            </dt>
            <dd className="text-primary-text mt-1 font-semibold">
              {formatDate(memberSince)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Welcome bonus
            </dt>
            <dd className="text-primary-text mt-1 font-semibold">
              {formatNumber(totals.bonus)} credits
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}
