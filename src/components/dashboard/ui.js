"use client";

import clsx from "clsx";

/**
 * The shared pieces of the dashboard.
 *
 * The app's own house style: semantic Tailwind tokens (`bg-bg-card`,
 * `border-divider`, `text-secondary-text`) rather than the older raw
 * `zinc/violet` strings, so the pages pick up the account's theme.
 */

export function Card({ className, children, ...rest }) {
  return (
    <section
      className={clsx(
        "bg-bg-card border border-divider rounded-xl p-6",
        className
      )}
      {...rest}
    >
      {children}
    </section>
  );
}

export function CardHeading({ title, description, action, className }) {
  return (
    <div
      className={clsx(
        "flex items-start justify-between gap-4 mb-5",
        className
      )}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-extrabold text-primary-text">{title}</h2>
        {description && (
          <p className="text-[11px] text-secondary-text mt-1 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/**
 * A number with a label.
 *
 * The value uses the font's proportional figures on purpose: `tabular-nums`
 * gives every digit the width of a zero, which makes a value like 121 look
 * loose at display sizes. Tabular figures belong in columns that line up.
 */
export function StatTile({ label, value, hint, tone = "default" }) {
  return (
    <div className="bg-bg-page/50 border border-divider/50 rounded-xl p-4">
      <div className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
        {label}
      </div>
      <div
        className={clsx(
          "text-2xl font-black mt-1.5",
          tone === "positive" && "text-emerald-400",
          tone === "negative" && "text-red-400",
          tone === "default" && "text-primary-text"
        )}
      >
        {value}
      </div>
      {hint && (
        <div className="text-[10px] text-secondary-text mt-1 leading-relaxed">
          {hint}
        </div>
      )}
    </div>
  );
}

export function TextField({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  hint,
  error,
  autoComplete,
  disabled,
  className,
}) {
  return (
    <div className={clsx("space-y-1.5", className)}>
      {label && (
        <label
          htmlFor={id}
          className="block text-[10px] uppercase font-bold text-secondary-text tracking-wider"
        >
          {label}
        </label>
      )}
      <input
        id={id}
        type={type}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        className={clsx(
          "w-full bg-bg-page border rounded-lg px-3.5 py-2.5 text-xs text-primary-text placeholder-secondary-text/50 focus:outline-none transition-colors",
          error
            ? "border-red-500/50 focus:border-red-400"
            : "border-divider focus:border-primary"
        )}
      />
      {error ? (
        <p className="text-[10px] text-red-400 leading-relaxed">{error}</p>
      ) : (
        hint && (
          <p className="text-[10px] text-secondary-text leading-relaxed">{hint}</p>
        )
      )}
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  className,
  type = "button",
  ...rest
}) {
  return (
    <button
      type={type}
      className={clsx(
        "px-4 py-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2",
        variant === "primary" &&
          "bg-primary text-primary-btn-text hover:bg-primary-hover shadow-md shadow-primary/15",
        variant === "secondary" &&
          "bg-bg-page border border-divider text-primary-text hover:bg-bg-card",
        variant === "danger" &&
          "bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/25",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A panel with nothing in it, and an explanation of why. */
export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      {Icon && (
        <div className="h-11 w-11 rounded-xl bg-bg-page border border-divider/50 flex items-center justify-center mb-4">
          <Icon className="text-secondary-text" />
        </div>
      )}
      <p className="text-sm font-bold text-primary-text">{title}</p>
      {description && (
        <p className="text-[11px] text-secondary-text mt-1.5 max-w-sm leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** A spinner for a panel that is loading. */
export function PanelLoading({ label = "Loading" }) {
  return (
    <div className="flex items-center justify-center py-14 gap-3">
      <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      <span className="text-xs text-secondary-text">{label}…</span>
    </div>
  );
}

/** A row of mutually exclusive choices — the range picker, the theme picker. */
export function SegmentedControl({ options, value, onChange, className }) {
  return (
    <div
      className={clsx(
        "inline-flex bg-bg-page border border-divider/60 rounded-lg p-1 gap-1",
        className
      )}
      role="group"
    >
      {options.map((option) => {
        const isActive = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            aria-pressed={isActive}
            className={clsx(
              "px-3 py-1.5 rounded-md text-[11px] font-bold transition-all",
              isActive
                ? "bg-bg-card text-primary-text shadow-sm border border-divider/40"
                : "text-secondary-text hover:text-primary-text"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Format a number for a table cell or a small stat. */
export function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value ?? 0);
}

/** Format cents as an amount in the currency it was paid in. */
export function formatMoney(cents, currency) {
  if (cents === null || cents === undefined) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "usd").toUpperCase(),
    }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}

/** Format a date the way the activity list shows it. */
export function formatDate(value) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(value));
  } catch {
    return "—";
  }
}

/** How the account signs in, in words. */
export function describeSignInMethod(method) {
  if (method === "google") return "Google";
  if (method === "both") return "Google and email";
  return "Email and password";
}

/** A short, human label for a ledger row. */
export function describeTransaction(row) {
  if (row.note) return row.note;
  switch (row.type) {
    case "bonus":
      return "Welcome bonus";
    case "purchase":
      return "Credit pack";
    case "generation":
      return "Hairstyle generation";
    case "refund":
      return "Generation refunded";
    default:
      return "Credit adjustment";
  }
}
