// The hairstyle options the Studio offers.
//
// These live in their own module because three places need them: the Studio's
// pickers, the dashboard's Preferences tab, and the route that validates a
// saved preference. Keeping one list means the picker cannot offer something
// the server would reject.
//
// Safe to import from the browser and from the server.

export const GENDERS = [
  { id: "unisex", name: "Unisex / Neutral" },
  { id: "female", name: "Female" },
  { id: "male", name: "Male" },
];

export const HAIR_STYLES = [
  { id: "short", name: "Short Hair Cut", desc: "Clean and neat short trim" },
  { id: "medium", name: "Medium Length", desc: "Shoulder-length cut" },
  { id: "long", name: "Long Hair", desc: "Flowing long tresses" },
  { id: "curly", name: "Curly Hair", desc: "Bouncy, defined curls" },
  { id: "pixie", name: "Pixie Cut", desc: "Short, trendy crop" },
  { id: "bob", name: "Classic Bob", desc: "Sleek bob cut" },
  { id: "buzzcut", name: "Buzz Cut", desc: "Very short shaved look" },
  { id: "bald", name: "Bald / Clean Shaved", desc: "No hair look" },
  { id: "undercut", name: "Undercut", desc: "Shaved sides with styled top" },
];

export const HAIR_COLORS = [
  { id: "black", name: "Natural Black", desc: "Deep dark hair color" },
  { id: "dark brown", name: "Dark Brown", desc: "Rich chocolate brown" },
  { id: "light brown", name: "Light Brown", desc: "Warm chestnut brown" },
  { id: "blonde", name: "Golden Blonde", desc: "Bright blonde highlights" },
  { id: "platinum blonde", name: "Platinum Blonde", desc: "Cool silver-blonde" },
  { id: "auburn", name: "Auburn / Red", desc: "Fiery ginger-red" },
  { id: "pink", name: "Pastel Pink", desc: "Soft neon pink shade" },
  { id: "blue", name: "Midnight Blue", desc: "Vibrant electric blue" },
  { id: "silver", name: "Silver Grey", desc: "Trendy metallic silver" },
  { id: "purple", name: "Lavender Purple", desc: "Rich royal purple" },
];

/** The ids the server will accept for a saved style. */
export const HAIR_STYLE_IDS = HAIR_STYLES.map((style) => style.id);

/** The ids the server will accept for a saved colour. */
export const HAIR_COLOR_IDS = HAIR_COLORS.map((color) => color.id);

/**
 * The colour themes the app ships.
 *
 * These are the values that exist in `globals.css`. Any other string would
 * silently fall back to the default palette, so the picker only offers these.
 */
export const THEMES = [
  { id: "default", name: "Default", swatch: "#8b5cf6" },
  { id: "cyberpunk", name: "Cyberpunk", swatch: "#f43f5e" },
  { id: "emerald", name: "Emerald", swatch: "#10b981" },
  { id: "sunset", name: "Sunset", swatch: "#f97316" },
  { id: "midnight", name: "Midnight", swatch: "#ffffff" },
];

export const THEME_IDS = THEMES.map((theme) => theme.id);
