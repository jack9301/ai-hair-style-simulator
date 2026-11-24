"use client";

import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { FiLogOut, FiShield, FiUnlock } from "react-icons/fi";
import toast from "react-hot-toast";
import {
  Button,
  Card,
  CardHeading,
  PanelLoading,
  TextField,
  describeSignInMethod,
  formatDate,
} from "./ui";

/**
 * The Security tab: the password, and the sessions.
 *
 * Two session actions, and the difference between them is worth stating:
 *
 * - "Sign out of this device" clears the cookie in this browser and leaves
 *   the other devices alone;
 * - "Sign out everywhere" bumps the account's session version, so every
 *   cookie that was issued stops working — including this one, which is why
 *   the browser is signed out afterwards.
 */
export default function SecurityPanel() {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch("/api/user/overview");
        if (!res.ok) throw new Error("Could not load your account.");
        const body = await res.json();
        if (!cancelled) setAccount(body);
      } catch (err) {
        if (!cancelled) toast.error(err.message || "Could not load your account.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasPassword = Boolean(account?.hasPassword);

  const handleChangePassword = async (event) => {
    event.preventDefault();
    setError("");

    if (newPassword !== confirmPassword) {
      setError("The two new passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/user/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: hasPassword ? currentPassword : undefined,
          newPassword,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || "Could not change your password.");
      }

      toast.success(
        "Your password has been changed. Please sign in again."
      );
      // The version bump that killed any stolen cookie also killed this one.
      await signOut({ callbackUrl: "/login" });
    } catch (err) {
      setError(err.message || "Could not change your password.");
      setSaving(false);
    }
  };

  const handleSignOutEverywhere = async () => {
    if (
      !confirm(
        "This signs you out on every device, including this one. Continue?"
      )
    ) {
      return;
    }

    try {
      const res = await fetch("/api/user/security/signout-everywhere", {
        method: "POST",
      });
      if (!res.ok) throw new Error("Could not sign out the other sessions.");
      toast.success("Every other session has been signed out.");
      await signOut({ callbackUrl: "/login" });
    } catch (err) {
      toast.error(err.message || "Could not sign out the other sessions.");
    }
  };

  if (loading) {
    return (
      <Card>
        <PanelLoading label="Loading your account" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeading
          title={hasPassword ? "Change your password" : "Set a password"}
          description={
            hasPassword
              ? "Your password is checked against the current one before it is changed."
              : "This account signs in with Google. Setting a password lets you sign in with your email address as well — you keep both."
          }
        />
        <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
          {hasPassword && (
            <TextField
              id="current-password"
              label="Current password"
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
            />
          )}

          <TextField
            id="new-password"
            label="New password"
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            hint="At least 8 characters. Longer beats complicated."
          />

          <TextField
            id="confirm-password"
            label="Confirm new password"
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            autoComplete="new-password"
            error={error}
          />

          <Button type="submit" disabled={saving || !newPassword}>
            {saving
              ? "Changing…"
              : hasPassword
                ? "Change password"
                : "Set password"}
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeading title="Sign-in" />
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Sign-in method
            </dt>
            <dd className="text-primary-text mt-1 font-semibold capitalize">
              {describeSignInMethod(account?.signInMethod)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Password last changed
            </dt>
            <dd className="text-primary-text mt-1 font-semibold">
              {hasPassword
                ? account?.passwordChangedAt
                  ? formatDate(account.passwordChangedAt)
                  : "Unknown"
                : "No password set"}
            </dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeading
          title="Sessions"
          description="This site does not keep a list of your devices — a session is a signed token, not a row in a table — so there is no device list to show. What it can do is end every session at once."
        />
        <div className="flex flex-wrap gap-3">
          <Button variant="danger" onClick={handleSignOutEverywhere}>
            <FiLogOut /> Sign out everywhere
          </Button>
          <Button variant="secondary" onClick={() => signOut({ callbackUrl: "/login" })}>
            <FiUnlock /> Sign out of this device
          </Button>
        </div>
      </Card>

      <Card>
        <CardHeading title="What this site cannot do" />
        <ul className="space-y-2 text-[11px] text-secondary-text leading-relaxed">
          <li className="flex gap-2">
            <FiShield className="text-[10px] mt-0.5 shrink-0" />
            <span>
              There is no &quot;forgot password&quot; link, because there is no
              mail provider configured to send one. A reset that cannot deliver
              a message is worse than no reset.
            </span>
          </li>
          <li className="flex gap-2">
            <FiShield className="text-[10px] mt-0.5 shrink-0" />
            <span>
              There is no two-factor authentication yet. It needs no mail
              provider, so it is the next thing worth adding.
            </span>
          </li>
        </ul>
      </Card>
    </div>
  );
}
