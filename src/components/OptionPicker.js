"use client";

import { useState } from "react";
import clsx from "clsx";
import {
  FaCut, FaTshirt, FaShoePrints, FaGem,
  FaWalking, FaSmile, FaImage, FaMale, FaCheck,
} from "react-icons/fa";
import { CATEGORIES, MAX_ACCESSORIES } from "@/lib/character-options";

/**
 * The character options as a picker.
 *
 * One component for both places a selection is made — the Studio, and the
 * dashboard's Preferences tab — so the two can never disagree about what can
 * be picked. `variant` switches the palette; the behaviour is identical.
 *
 * The value is the selection payload itself (`{ hair: { style: "curly" } }`),
 * and it is edited immutably: the parent holds the one copy.
 *
 * The rules the server enforces are mirrored here so the picker cannot offer
 * a combination the server would refuse: "no accessories" clears the rest of
 * the set, and the set stops growing at the cap.
 */

const CATEGORY_ICONS = {
  cut: FaCut,
  shirt: FaTshirt,
  shoe: FaShoePrints,
  sparkles: FaGem,
  pose: FaWalking,
  emotion: FaSmile,
  background: FaImage,
  build: FaMale,
};

/** The two palettes: the Studio's fixed dark zinc, the dashboard's theme. */
const PALETTES = {
  studio: {
    tab: "text-zinc-400 hover:text-white",
    tabActive: "text-white border-violet-500",
    tabIdle: "border-transparent",
    dot: "bg-violet-400",
    chip: "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white",
    chipActive: "bg-violet-600/20 border-violet-500 text-white font-extrabold",
    chipDisabled: "opacity-40 cursor-not-allowed",
    label: "text-zinc-400",
    counter: "text-zinc-500",
  },
  dashboard: {
    tab: "text-secondary-text hover:text-primary-text",
    tabActive: "text-primary-text border-primary",
    tabIdle: "border-transparent",
    dot: "bg-primary",
    chip: "bg-bg-page border-divider text-secondary-text hover:border-primary/40 hover:text-primary-text",
    chipActive: "bg-primary/10 border-primary text-primary-text font-extrabold",
    chipDisabled: "opacity-40 cursor-not-allowed",
    label: "text-secondary-text",
    counter: "text-secondary-text",
  },
};

/** Is the category's aspect left at its default? */
function isDefaultValue(value) {
  return value === undefined || value === "none" ||
    (Array.isArray(value) && value.length === 0);
}

/** Does this category have anything picked? */
function categoryHasPicks(category, value) {
  const chosen = value?.[category.id];
  if (!chosen) return false;
  return Object.values(chosen).some((v) => !isDefaultValue(v));
}

function setAspect(value, categoryId, aspectId, next) {
  const copy = { ...(value || {}) };
  const cat = { ...(copy[categoryId] || {}) };
  if (next === undefined || next === "none" || (Array.isArray(next) && next.length === 0)) {
    // "Keep as it is" and an empty set are both the default: leave the key
    // out rather than carry a meaningless value around.
    delete cat[aspectId];
  } else {
    cat[aspectId] = next;
  }
  if (Object.keys(cat).length === 0) delete copy[categoryId];
  else copy[categoryId] = cat;
  return copy;
}

/** A colour aspect, as a row of swatches. */
function ColorAspect({ category, aspect, value, onChange, palette }) {
  const current = value?.[category.id]?.[aspect.id] ?? "none";
  return (
    <div className="flex flex-wrap gap-2">
      {aspect.options.map((option) => {
        const isSelected = current === option.id;
        return (
          <button
            key={option.id}
            type="button"
            title={option.label}
            aria-pressed={isSelected}
            onClick={() => onChange(setAspect(value, category.id, aspect.id, option.id))}
            className={clsx(
              "h-7 w-7 rounded-full border-2 transition-all cursor-pointer flex items-center justify-center",
              isSelected
                ? "border-white scale-110 shadow-md"
                : "border-black/20 hover:scale-105",
              option.id === "none" && "bg-transparent"
            )}
            style={option.swatch ? { background: option.swatch } : undefined}
          >
            {option.id === "none" ? (
              <span className="text-[8px] font-black text-zinc-400 leading-none">∅</span>
            ) : isSelected ? (
              <FaCheck className="text-[9px] text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** A single-select aspect, as chips. */
function SingleAspect({ category, aspect, value, onChange, palette }) {
  const current = value?.[category.id]?.[aspect.id] ?? "none";
  return (
    <div className="flex flex-wrap gap-1.5">
      {aspect.options.map((option) => {
        const isSelected = current === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onChange(setAspect(value, category.id, aspect.id, option.id))}
            className={clsx(
              "px-2.5 py-1.5 rounded-md border text-[10px] font-bold transition-all cursor-pointer",
              isSelected ? palette.chipActive : palette.chip
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** The accessories aspect, as a set of toggles with the cap and the exclusive. */
function MultiAspect({ category, aspect, value, onChange, palette }) {
  const current = value?.[category.id]?.[aspect.id] ?? [];
  const atCap = current.length >= (category.maxItems || MAX_ACCESSORIES) && !current.includes("none");

  const toggle = (option) => {
    let next;
    if (option.id === category.exclusive) {
      // The exclusive option replaces the whole set — and picks it again to
      // take it back off.
      next = current.includes(option.id) ? [] : [option.id];
    } else if (current.includes(option.id)) {
      next = current.filter((id) => id !== option.id);
    } else {
      // Picking anything real clears "no accessories" — the two cannot both
      // be true, and the server refuses the combination.
      next = [...current.filter((id) => id !== category.exclusive), option.id];
    }
    onChange(setAspect(value, category.id, aspect.id, next));
  };

  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {aspect.options.map((option) => {
          const isSelected = current.includes(option.id);
          const isBlocked = !isSelected && atCap && option.id !== category.exclusive;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={isSelected}
              disabled={isBlocked}
              onClick={() => toggle(option)}
              className={clsx(
                "px-2.5 py-1.5 rounded-md border text-[10px] font-bold transition-all cursor-pointer",
                isSelected ? palette.chipActive : palette.chip,
                isBlocked && palette.chipDisabled
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <p className={clsx("text-[9px] font-bold mt-2", palette.counter)}>
        {current.filter((id) => id !== category.exclusive).length} of {category.maxItems || MAX_ACCESSORIES} picked
      </p>
    </div>
  );
}

export default function OptionPicker({ value, onChange, variant = "studio" }) {
  const palette = PALETTES[variant] || PALETTES.studio;
  const [active, setActive] = useState("hair");
  const category = CATEGORIES.find((c) => c.id === active) || CATEGORIES[0];

  return (
    <div>
      {/* The category tabs. A dot marks the ones with something picked. */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-zinc-800/60 mb-3" role="tablist">
        {CATEGORIES.map((c) => {
          const Icon = CATEGORY_ICONS[c.icon] || FaCut;
          const isActive = c.id === active;
          const hasPicks = categoryHasPicks(c, value);
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActive(c.id)}
              title={c.label}
              className={clsx(
                "relative flex items-center gap-1.5 pb-2 pt-1 text-[10px] font-black uppercase tracking-wider border-b-2 transition-colors cursor-pointer",
                palette.tab,
                isActive ? palette.tabActive : palette.tabIdle
              )}
            >
              <Icon className="text-[10px]" />
              <span className="hidden sm:inline">{c.label}</span>
              {hasPicks && (
                <span className={clsx("absolute -top-0.5 -right-1 h-1.5 w-1.5 rounded-full", palette.dot)} />
              )}
            </button>
          );
        })}
      </div>

      {/* The active category's aspects. */}
      <div className="space-y-4">
        {category.aspects.map((aspect) => (
          <div key={aspect.id}>
            <div className={clsx("text-[9px] font-black uppercase tracking-wider mb-1.5", palette.label)}>
              {aspect.label}
            </div>
            {aspect.id === "color" ? (
              <ColorAspect category={category} aspect={aspect} value={value} onChange={onChange} palette={palette} />
            ) : aspect.multi ? (
              <MultiAspect category={category} aspect={aspect} value={value} onChange={onChange} palette={palette} />
            ) : (
              <SingleAspect category={category} aspect={aspect} value={value} onChange={onChange} palette={palette} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
