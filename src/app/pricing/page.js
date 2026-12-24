"use client";

import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import Footer from "@/components/Footer";
import { FaCheck, FaInfoCircle } from "react-icons/fa";
import axios from "axios";
import toast, { Toaster } from "react-hot-toast";
import config from "@/lib/config";

// The packs are read from the same place Stripe prices them from.
//
// This page used to carry its own list, and the two had drifted apart: the
// page advertised 100 / 250 / 600 / 2000 credits while the checkout charged
// for 1000 / 2000 / 4000 / 10000. A customer read the page and bought
// something ten times bigger than they were told.
const PACK_COPY = {
  basic: "Perfect for testing custom prompts and exploring styles.",
  standard: "Ideal for regular creators wanting high resolution outputs.",
  pro: "Designed for power users demanding batch exports and high speed.",
  business: "Maximum value pack for agency workflows and large volume generations.",
};

const PLANS = Object.values(config.stripe.plans).map((plan) => ({
  id: plan.id,
  name: plan.name,
  price: `$${(plan.price / 100).toFixed(0)}`,
  credits: plan.credits,
  description: PACK_COPY[plan.id] || "A pack of credits for AI hairstyle generation.",
  popular: plan.id === "pro",
}));

export default function Pricing() {
  const { data: session, status } = useSession();
  const [loadingPlan, setLoadingPlan] = useState(null);
  const [billingMode, setBillingMode] = useState(null);

  // Say something after the customer comes back from Stripe.
  //
  // The query string is read from `window` rather than with
  // `useSearchParams`, which would need a Suspense boundary around this
  // page and would make the whole pricing table client-rendered for one
  // query parameter.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (params.get("success") === "true") {
      toast.success(
        "Payment received. Your credits are being added to your account — they usually land within a few seconds."
      );
    } else if (params.get("canceled") === "true") {
      toast("Checkout canceled. Nothing was charged.");
    }
  }, []);

  // Whether this deployment is taking real money or running a rehearsal.
  // It is asked of the server, because the page cannot tell the difference
  // by looking at itself.
  useEffect(() => {
    let cancelled = false;

    fetch("/api/billing/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) setBillingMode(body.mode);
      })
      .catch(() => {
        // Nothing to say — the page works without it.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckout = async (planId) => {
    if (status !== "authenticated") {
      toast.error("You must sign in with Google to purchase credit packages.");
      return;
    }

    setLoadingPlan(planId);
    try {
      const { data } = await axios.post("/api/checkout", { planId });
      if (data.url) {
        window.location.assign(data.url);
      } else {
        throw new Error("No redirection URL returned");
      }
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Failed to trigger Stripe checkout session.");
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg-page select-none text-primary-text overflow-hidden">
      <Toaster position="top-right" />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-12 sm:px-6 lg:px-8 flex flex-col gap-10 overflow-y-auto scrollbar-subtle items-center">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-primary/10 border border-primary/20 rounded-full mb-1">
            <FaInfoCircle className="text-primary text-xs" />
            <span className="text-[10px] font-black text-primary uppercase tracking-widest">Pricing Plans</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight uppercase">Buy Credits Packs</h1>
          <p className="text-xs sm:text-sm text-secondary-text max-w-lg leading-relaxed">
            Purchase flexible credit packages to perform high-resolution predictions. Keep all profits — we handle AI infrastructure.
          </p>

          {/* A test-mode checkout takes card details and moves no money. Saying
              so is the difference between a customer who knows and a customer
              who thinks they have paid. */}
          {billingMode === "test" && (
            <div className="max-w-lg rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Test mode
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-text">
                Payments on this deployment are running in Stripe&apos;s test
                mode. No real money is charged and no payment details are
                stored.
              </p>
            </div>
          )}

          {billingMode === "unset" && (
            <div className="max-w-lg rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-left">
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-400">
                Payments unavailable
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-text">
                This deployment is not set up to take payments yet. Please try
                again later.
              </p>
            </div>
          )}
        </div>

        {/* Pricing Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 w-full max-w-5xl">
          {PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`relative bg-bg-card border rounded-lg p-6 flex flex-col justify-between gap-6 transition-all duration-300 hover:shadow-2xl hover:-translate-y-1 ${
                plan.popular ? "border-primary shadow-xl shadow-primary/5 scale-105" : "border-divider/50 shadow-md"
              }`}
            >
              {plan.popular && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-primary text-white text-[9px] font-black uppercase px-3 py-1 rounded-full tracking-wider shadow">
                  Most Popular
                </span>
              )}

              <div className="space-y-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-extrabold uppercase tracking-wide text-primary-text">{plan.name}</h3>
                  <p className="text-2xl font-black tracking-tight text-white">{plan.price}</p>
                </div>
                
                <div className="text-xs bg-bg-page/50 border border-divider/30 p-3 rounded text-center font-extrabold text-primary">
                  {plan.credits} Art Credits
                </div>

                <p className="text-xs text-secondary-text leading-relaxed font-medium min-h-[3rem]">{plan.description}</p>
                
                <ul className="space-y-2 border-t border-divider/30 pt-4 text-xs font-semibold text-secondary-text">
                  <li className="flex items-center gap-2">
                    <FaCheck className="text-primary text-[10px]" />
                    <span>Dynamic aspect ratios</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <FaCheck className="text-primary text-[10px]" />
                    <span>HD image downloads</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <FaCheck className="text-primary text-[10px]" />
                    <span>No subscription required</span>
                  </li>
                </ul>
              </div>

              <button
                onClick={() => handleCheckout(plan.id)}
                disabled={loadingPlan !== null}
                className={`w-full py-3 rounded-full text-xs font-bold transition-all shadow-md cursor-pointer select-none active:scale-[0.98] ${
                  plan.popular ? "bg-primary text-white hover:bg-primary-hover shadow-primary/15" : "bg-bg-page hover:bg-bg-card text-primary-text border border-divider"
                }`}
              >
                {loadingPlan === plan.id ? "Loading checkout..." : "Purchase Credits"}
              </button>
            </div>
          ))}
        </div>
      </main>

      <Footer />
    </div>
  );
}
