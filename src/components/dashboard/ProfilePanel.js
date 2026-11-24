"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import {
  Button,
  Card,
  CardHeading,
  PanelLoading,
  TextField,
} from "./ui";

/**
 * The Profile tab: the name the app shows, and the facts it cannot change.
 *
 * The email address is shown but not editable: there is no mail provider
 * configured, so a changed address could not be verified, and an unverified
 * change is how an account gets locked out of its own recovery path.
 */
export default function ProfilePanel() {
  const { data: session, status } = useSession();
  const [name, setName] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // `null` means "the account's own value". Copying it into state the moment
  // the session arrives would show the old name until the session loads and
  // then replace what was typed.
  const nameValue = name ?? session?.user?.name ?? "";

  const handleSave = async (event) => {
    event.preventDefault();
    const trimmed = nameValue.trim();
    if (!trimmed) {
      setError("Please enter a display name.");
      return;
    }
    if (trimmed.length > 80) {
      setError("Display name must be at most 80 characters.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || "Could not save your profile.");
      }
      toast.success("Your name has been updated.");
    } catch (err) {
      toast.error(err.message || "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  };

  if (status === "loading") {
    return (
      <Card>
        <PanelLoading label="Loading your profile" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeading
          title="Display name"
          description="The name shown next to your account."
        />
        <form onSubmit={handleSave} className="space-y-4 max-w-md">
          <TextField
            id="profile-name"
            label="Name"
            value={nameValue}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            placeholder="Your name"
            autoComplete="name"
            error={error}
          />
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save name"}
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeading
          title="Account details"
          description="These cannot be changed here."
        />
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Email address
            </dt>
            <dd className="text-primary-text mt-1 font-semibold break-all">
              {session?.user?.email || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider font-bold text-secondary-text">
              Account
            </dt>
            <dd className="text-primary-text mt-1 font-semibold">
              {session?.user?.image ? (
                <span className="inline-flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={session.user.image}
                    alt=""
                    className="h-5 w-5 rounded-full object-cover"
                  />
                  Connected
                </span>
              ) : (
                "Email and password"
              )}
            </dd>
          </div>
        </dl>
        <p className="text-[10px] text-secondary-text mt-5 leading-relaxed">
          The email address cannot be changed on this site: there is no mail
          provider configured to verify a new address, and an address that
          cannot be verified is an account that cannot be recovered.
        </p>
      </Card>
    </div>
  );
}
