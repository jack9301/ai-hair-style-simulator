"use client";

import clsx from "clsx";
import {
  FiGrid,
  FiBarChart2,
  FiCreditCard,
  FiUser,
  FiShield,
  FiSliders,
} from "react-icons/fi";
import { formatNumber } from "./ui";

/**
 * The dashboard's sections.
 *
 * The order is the order somebody would want them: what is my balance, what
 * did I spend it on, what did I buy, who am I, is my account safe, and how
 * does it look.
 */
export const DASHBOARD_TABS = [
  { id: "overview", label: "Overview", icon: FiGrid },
  { id: "usage", label: "Usage", icon: FiBarChart2 },
  { id: "billing", label: "Billing", icon: FiCreditCard },
  { id: "profile", label: "Profile", icon: FiUser },
  { id: "security", label: "Security", icon: FiShield },
  { id: "preferences", label: "Preferences", icon: FiSliders },
];

export default function DashboardNav({ active, onChange, credits, name, image }) {
  return (
    <>
      {/* The sidebar, on the wider screens. */}
      <aside className="hidden md:flex md:w-[260px] border-r border-divider flex-col flex-shrink-0 overflow-y-auto">
        <div className="p-5 border-b border-divider">
          <div className="flex items-center gap-3">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={image}
                alt=""
                className="h-10 w-10 rounded-full object-cover border border-divider"
              />
            ) : (
              <div className="h-10 w-10 rounded-full bg-primary/15 border border-primary/30 flex items-center justify-center text-primary font-black">
                {(name || "?").trim().charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-primary-text truncate">
                {name || "Your account"}
              </div>
              <div className="text-[10px] text-secondary-text mt-0.5">
                {formatNumber(credits)} credits
              </div>
            </div>
          </div>
        </div>

        <nav className="p-3 flex flex-col gap-1">
          {DASHBOARD_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChange(tab.id)}
                aria-current={isActive ? "page" : undefined}
                className={clsx(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs font-bold transition-all cursor-pointer",
                  isActive
                    ? "bg-primary/10 text-primary border border-primary/20"
                    : "text-secondary-text hover:text-primary-text hover:bg-bg-card border border-transparent"
                )}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* The tab strip, on the narrow screens. */}
      <div className="md:hidden border-b border-divider overflow-x-auto scrollbar-subtle">
        <div className="flex gap-1 p-3 min-w-max">
          {DASHBOARD_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChange(tab.id)}
                aria-current={isActive ? "page" : undefined}
                className={clsx(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap",
                  isActive
                    ? "bg-primary/10 text-primary border border-primary/20"
                    : "text-secondary-text border border-transparent"
                )}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
