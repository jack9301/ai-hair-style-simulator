"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import DashboardNav from "@/components/dashboard/DashboardNav";
import OverviewPanel from "@/components/dashboard/OverviewPanel";
import UsagePanel from "@/components/dashboard/UsagePanel";
import BillingPanel from "@/components/dashboard/BillingPanel";
import ProfilePanel from "@/components/dashboard/ProfilePanel";
import SecurityPanel from "@/components/dashboard/SecurityPanel";
import PreferencesPanel from "@/components/dashboard/PreferencesPanel";

/**
 * The heading above each panel.
 *
 * The nav already names the section, so this is a sentence rather than a
 * second title — it says what the section is for.
 */
const PANEL_COPY = {
  overview: {
    title: "Overview",
    description: "Your balance, what you have spent it on, and what has happened recently.",
  },
  usage: {
    title: "Usage",
    description: "How your credits have moved, bucketed by the calendar in your own timezone.",
  },
  billing: {
    title: "Billing",
    description: "Buy more credits, and see what you have bought.",
  },
  profile: {
    title: "Profile",
    description: "The name this site shows for you, and the facts it cannot change.",
  },
  security: {
    title: "Security",
    description: "Your password, and the sessions that are open.",
  },
  preferences: {
    title: "Preferences",
    description: "How the site looks, and what the studio opens on.",
  },
};

export default function DashboardPage() {
  const { data: session } = useSession();
  const [active, setActive] = useState("overview");

  const copy = PANEL_COPY[active] || PANEL_COPY.overview;

  return (
    <div className="flex-1 flex min-h-0">
      <DashboardNav
        active={active}
        onChange={setActive}
        credits={session?.user?.credits}
        name={session?.user?.name}
        image={session?.user?.image}
      />

      <main className="flex-1 overflow-y-auto scrollbar-subtle min-w-0">
        <div className="max-w-5xl mx-auto px-5 py-7 md:px-8 md:py-9">
          <header className="mb-7">
            <h1 className="text-xl font-black text-primary-text">{copy.title}</h1>
            <p className="text-[11px] text-secondary-text mt-1.5 leading-relaxed">
              {copy.description}
            </p>
          </header>

          {active === "overview" && <OverviewPanel onNavigate={setActive} />}
          {active === "usage" && <UsagePanel />}
          {active === "billing" && <BillingPanel />}
          {active === "profile" && <ProfilePanel />}
          {active === "security" && <SecurityPanel />}
          {active === "preferences" && <PreferencesPanel />}
        </div>
      </main>
    </div>
  );
}
