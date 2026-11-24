import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";

// The session is read on every request, so this page can never be cached.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Your account — AI Hairstyle Simulator",
  description: "Your credit balance, your usage, your purchases and your account settings.",
};

/**
 * The guard in front of the dashboard.
 *
 * This is a server component on purpose. A client-side guard would render the
 * whole dashboard shell to somebody who is not signed in and then swap it for
 * the sign-in page a moment later — a flash of an empty account, and a page
 * that a signed-out visitor could read in the source. Checking the session
 * here means the redirect happens before anything is painted.
 *
 * The callbackUrl sends the visitor back to the dashboard after they sign in,
 * which is the whole reason they were sent here in the first place.
 */
export default async function DashboardLayout({ children }) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect("/login?callbackUrl=%2Fdashboard");
  }

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-bg-page">
      {children}
    </div>
  );
}
