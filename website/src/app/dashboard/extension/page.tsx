"use client";

import { request } from "@/lib/postgres/client";
import { useMutation } from "@tanstack/react-query";
import { ExternalLink, Loader2, Puzzle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

export default function ExtensionPage() {
  const revokeAll = useMutation({mutationFn:()=>request<{revoked:number}>("extension/revoke-all",{})}).mutateAsync;
  const [revoking, setRevoking] = useState(false);

  const onRevokeAll = async () => {
    setRevoking(true);
    try {
      const res = await revokeAll();
      toast.success(
        res.revoked > 0
          ? `Revoked ${res.revoked} extension session${res.revoked === 1 ? "" : "s"}.`
          : "No active sessions to revoke.",
      );
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Extension
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          SomVerba on the web
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">
          The browser extension gives you rewrite, fix, and tone actions on
          any editable field. Install it once and sign in with your existing
          account.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
              <Puzzle className="size-5" />
            </span>
            <div>
              <p className="font-semibold text-foreground">Install</p>
              <p className="text-xs text-muted-foreground">
                ExternalLink, Edge, Brave and other Chromium browsers.
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            The extension is currently distributed as an unpacked build. Load
            it from the extension folder in developer mode until the ExternalLink
            Web Store listing lands.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              render={
                <a
                  href="https://chrome.google.com/webstore/category/extensions"
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              <ExternalLink className="size-4" /> ExternalLink store
            </Button>
            <Button variant="outline" render={<Link href="/#extension" />}>
              Learn more
            </Button>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-accent text-accent-foreground">
              <ShieldCheck className="size-5" />
            </span>
            <div>
              <p className="font-semibold text-foreground">Sessions</p>
              <p className="text-xs text-muted-foreground">
                Sign out every extension install linked to your account.
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            If you&apos;ve lost a device or want to force a fresh sign-in
            everywhere, revoke all active tokens. The extension will prompt
            you to sign in again the next time it opens.
          </p>
          <Button
            className="mt-5"
            variant="outline"
            onClick={onRevokeAll}
            disabled={revoking}
          >
            {revoking && <Loader2 className="size-4 animate-spin" />}
            Revoke all sessions
          </Button>
        </div>
      </div>
    </div>
  );
}
