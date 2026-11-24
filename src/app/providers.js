"use client";

import { SessionProvider, useSession } from "next-auth/react";
import { useEffect } from "react";
import { applyTheme } from "@/lib/theme";

/**
 * Keep the document's theme in step with the account.
 *
 * The theme lives on the user row, so it has to be read through the session.
 * This has to sit *inside* `SessionProvider` to call `useSession`, which is
 * why it is its own component rather than something `Providers` does.
 *
 * The pre-paint script in `layout.js` has already set the theme from the
 * cached copy by the time this runs; this is the pass that makes the account
 * the source of truth and re-caches it.
 */
function ThemeSync() {
  const { data: session } = useSession();

  useEffect(() => {
    if (!session?.user) return;
    applyTheme(session.user.theme || "default");
  }, [session?.user?.theme, session?.user]);

  return null;
}

export function Providers({ children }) {
  return (
    <SessionProvider>
      <ThemeSync />
      {children}
    </SessionProvider>
  );
}
