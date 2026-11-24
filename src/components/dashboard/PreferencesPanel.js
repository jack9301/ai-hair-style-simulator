"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { FiCheck, FiSliders } from "react-icons/fi";
import toast from "react-hot-toast";
import { THEMES } from "@/lib/hairstyle-options";
import { optionById } from "@/lib/character-options";
import { validateSelection } from "@/lib/character-prompt";
import { applyTheme } from "@/lib/theme";
import OptionPicker from "@/components/OptionPicker";
import { Button, Card, CardHeading } from "./ui";

/**
 * The Preferences tab: the theme, and what the studio opens on.
 *
 * The theme is applied the moment it is chosen rather than on the next
 * visit, so the picker shows what it does.
 *
 * The fields start as `null` and mean "whatever the account says". Copying
 * the session's values into state the moment it arrives would be a second
 * source of truth, and it would flash the wrong value first: the session
 * arrives after the page has already rendered.
 */

/**
 * The account's saved selection, or — from before selections existed — its
 * saved style and colour, read into the picker's shape. Every id is checked
 * against the catalogue, so a preference saved by an older version of the
 * app cannot produce a chip the picker does not have.
 */
function readAccountSelection(user) {
  const raw = user?.preferredOptions;
  if (raw) {
    const checked = validateSelection(raw);
    if (checked.ok) return checked.selection;
  }
  const style = user?.preferredStyle && optionById("hair", "style", user.preferredStyle);
  const color = user?.preferredColor && optionById("hair", "color", user.preferredColor);
  const hair = {};
  if (style && style.prompt !== null) hair.style = style.id;
  if (color && color.prompt !== null) hair.color = color.id;
  return Object.keys(hair).length > 0 ? { hair } : null;
}

export default function PreferencesPanel() {
  const { data: session, update: updateSession } = useSession();
  const [theme, setTheme] = useState(null);
  const [pickedSelection, setPickedSelection] = useState(null);
  const [saving, setSaving] = useState(false);

  const themeValue = theme ?? session?.user?.theme ?? "default";
  // Nothing picked here yet means the account's own value — and an account
  // with nothing saved means "keep everything the way the photo has it",
  // which is the empty selection.
  const selectionValue =
    pickedSelection ?? readAccountSelection(session?.user) ?? {};

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: themeValue,
          // The legacy style and colour fields are derived from this on the
          // server, so the two can never disagree.
          preferredOptions: selectionValue,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || "Could not save your preferences.");
      }

      // The session carries the theme and the selection, so it has to be
      // refreshed for the navbar and the studio to see the new ones.
      await updateSession();
      toast.success("Your preferences have been saved.");
    } catch (err) {
      toast.error(err.message || "Could not save your preferences.");
    } finally {
      setSaving(false);
    }
  };

  const pickTheme = (next) => {
    setTheme(next);
    // Live, so the picker shows what it does. The save button makes it stick.
    applyTheme(next);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeading
          title="Theme"
          description="The colour theme the dashboard, the navbar, the pricing page and the sign-in page use."
        />
        <div className="flex flex-wrap gap-3">
          {THEMES.map((option) => {
            const isActive = themeValue === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => pickTheme(option.id)}
                aria-pressed={isActive}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-all cursor-pointer ${
                  isActive
                    ? "border-primary bg-primary/10"
                    : "border-divider hover:border-primary/40"
                }`}
              >
                <span
                  className="h-6 w-6 rounded-full border border-black/20"
                  style={{ background: option.swatch }}
                />
                <span className="text-[11px] font-bold text-primary-text">
                  {option.name}
                </span>
                {isActive && <FiCheck className="text-primary text-[10px]" />}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-secondary-text mt-4 leading-relaxed">
          The theme covers the dashboard, the navbar, the pricing page and the
          sign-in page. The studio and the gallery still use their own fixed
          colours — converting those is a separate piece of work.
        </p>
      </Card>

      <Card>
        <CardHeading
          title="What the studio opens on"
          description="The character options the studio is pre-set to when you arrive. Anything left at “keep as it is” stays the way the photo has it."
        />
        <OptionPicker
          value={selectionValue}
          onChange={setPickedSelection}
          variant="dashboard"
        />
      </Card>

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save preferences"}
        </Button>
        <span className="text-[11px] text-secondary-text inline-flex items-center gap-1.5">
          <FiSliders className="text-[10px]" />
          Saved to your account, not just this browser.
        </span>
      </div>
    </div>
  );
}
