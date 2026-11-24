"use client";

import { useEffect, useState } from "react";
import { FiCreditCard, FiShoppingBag } from "react-icons/fi";
import toast from "react-hot-toast";
import config from "@/lib/config";
import {
  Card,
  CardHeading,
  EmptyState,
  PanelLoading,
  formatDate,
  formatMoney,
  formatNumber,
} from "./ui";

const PACK_COPY = {
  basic: "For a first look around.",
  standard: "For a regular month of styling.",
  pro: "For somebody who styles most weeks.",
  business: "For studios and agencies.",
};

/**
 * The Billing tab: buy more credits, and see what has been bought.
 *
 * The packs are read from the same place Stripe prices them from, so the
 * number on the button is the number that lands in the account.
 */
export default function BillingPanel() {
  const [purchases, setPurchases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch("/api/user/overview");
        if (!res.ok) throw new Error("Could not load your purchases.");
        const body = await res.json();
        if (!cancelled) setPurchases(body.purchases || []);
      } catch (err) {
        if (!cancelled) {
          toast.error(err.message || "Could not load your purchases.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleBuy = async (planId) => {
    setBuying(planId);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || "Could not start the checkout.");
      }
      if (!body?.url) throw new Error("The checkout did not return a link.");
      window.location.assign(body.url);
    } catch (err) {
      toast.error(err.message || "Could not start the checkout.");
      setBuying(null);
    }
  };

  const plans = Object.values(config.stripe.plans);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-extrabold text-primary-text">Credit packs</h2>
        <p className="text-[11px] text-secondary-text mt-1 leading-relaxed">
          Credits do not expire. One hairstyle costs 18 credits.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {plans.map((plan) => (
          <Card key={plan.id} className="flex flex-col justify-between gap-4 p-5">
            <div>
              <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
                {plan.name}
              </div>
              <div className="text-3xl font-black text-primary-text mt-1">
                ${(plan.price / 100).toFixed(0)}
              </div>
              <div className="text-[11px] font-bold text-primary mt-1">
                {formatNumber(plan.credits)} credits
              </div>
              <p className="text-[11px] text-secondary-text mt-2 leading-relaxed">
                {PACK_COPY[plan.id] || "A pack of credits."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleBuy(plan.id)}
              disabled={buying !== null}
              className="w-full py-2.5 rounded-lg bg-primary text-primary-btn-text text-xs font-bold hover:bg-primary-hover transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md shadow-primary/15"
            >
              {buying === plan.id ? "Starting checkout…" : "Buy"}
            </button>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeading
          title="Purchase history"
          description="Every credit pack bought on this account."
        />
        {loading ? (
          <PanelLoading label="Loading your purchases" />
        ) : purchases.length === 0 ? (
          <EmptyState
            icon={FiShoppingBag}
            title="No purchases yet"
            description="Buy a credit pack and it will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <caption className="sr-only">Credit packs bought on this account</caption>
              <thead>
                <tr className="text-left text-secondary-text">
                  <th scope="col" className="py-2 pr-3 font-bold">
                    Pack
                  </th>
                  <th scope="col" className="py-2 pr-3 font-bold text-right">
                    Credits
                  </th>
                  <th scope="col" className="py-2 pr-3 font-bold text-right">
                    Paid
                  </th>
                  <th scope="col" className="py-2 font-bold text-right">
                    Date
                  </th>
                </tr>
              </thead>
              <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
                {purchases.map((row) => (
                  <tr key={row.id} className="border-t border-divider/40">
                    <th scope="row" className="py-2 pr-3 text-left font-semibold text-primary-text">
                      {row.note || "Credit pack"}
                    </th>
                    <td className="py-2 pr-3 text-right text-primary-text font-bold">
                      {formatNumber(row.amount)}
                    </td>
                    <td className="py-2 pr-3 text-right text-secondary-text">
                      {formatMoney(row.amountPaid, row.currency)}
                    </td>
                    <td className="py-2 text-right text-secondary-text">
                      {formatDate(row.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
