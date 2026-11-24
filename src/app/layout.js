import { Inter, Outfit } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import Navbar from "../components/Navbar";
import { THEME_IDS } from "@/lib/hairstyle-options";
import { THEME_STORAGE_KEY } from "@/lib/theme";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

export const metadata = {
  title: "AI Hairstyle Simulator - Virtual Hair Makeover",
  description: "Try on new hairstyles and hair colors virtually using AI. Upload a photo and transform your look instantly.",
};

/**
 * Set the theme before the browser paints.
 *
 * The account's theme is known to the server, but the page is rendered before
 * the session arrives — so a `useEffect` would apply it a frame late and
 * every load would flash the default palette first. This script runs inline,
 * in the document, before anything is painted, and reads the cached copy of
 * the theme.
 *
 * The cached value is checked against the known themes rather than trusted:
 * `localStorage` is writable by anything running on the origin, and an
 * attribute value is interpolated into the DOM. The list below is a literal
 * from this file — nothing from storage is ever interpolated into the script.
 */
const themeScript = `
(function () {
  try {
    var themes = ${JSON.stringify(THEME_IDS)};
    var stored = window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (stored && stored !== "default" && themes.indexOf(stored) !== -1) {
      document.documentElement.setAttribute("data-theme", stored);
    }
  } catch (e) {
    /* storage unavailable — the default palette is fine */
  }
})();
`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${inter.variable} ${outfit.variable} h-full w-full dark`} style={{ colorScheme: "dark" }}>
      <body className={`${inter.className} h-full w-full flex flex-col antialiased bg-zinc-950 text-zinc-100 font-sans overflow-hidden`}>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <Providers>
          <Navbar />
          <div className="flex-1 flex flex-col overflow-hidden min-h-0">
            {children}
          </div>
        </Providers>
      </body>
    </html>
  );
}
