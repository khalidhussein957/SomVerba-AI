"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect, type ReactNode } from "react";
import { AppSidebar } from "@/components/nav/app-sidebar";
import { hydrateUIStore, useUIStore } from "@/stores/ui";
import { cn } from "@/lib/utils";

type Props = {
  children: ReactNode;
  section: "user" | "admin";
};

/**
 * Two-column shell (sidebar + main) on large screens. When the user
 * toggles focus mode from the editor, we collapse the sidebar column
 * so the editor gets the full page width. The sidebar is unmounted
 * (not just hidden) in focus mode so its own sticky positioning and
 * scroll state don't linger off-screen.
 */
export function AppShell({ children, section }: Props) {
  const focusMode = useUIStore((s) => s.focusMode);
  const ensureMinePersonal = useMutation(api.workspaces.ensureMinePersonal);
  // Hydrate persisted panel prefs once we mount on the client. Kept
  // here (not in the root layout) so landing/auth pages don't pay for
  // a localStorage read they'll never use.
  useEffect(() => {
    hydrateUIStore();
  }, []);
  // Ensure the caller has a personal workspace + any legacy documents
  // are backfilled into it. Idempotent server-side, so calling on
  // every dashboard mount is safe. Errors are swallowed — if the
  // network is down or the mutation fails, the user's next explicit
  // action (create doc, open editor) will retry via its own code path.
  useEffect(() => {
    void ensureMinePersonal().catch(() => {
      /* provisioning is best-effort on mount */
    });
  }, [ensureMinePersonal]);
  return (
    <div
      className={cn(
        "min-h-svh bg-background text-foreground",
        focusMode ? "" : "lg:grid lg:grid-cols-[18rem_1fr]",
      )}
    >
      {!focusMode && <AppSidebar section={section} />}
      <main
        className={cn(
          "min-w-0 py-8 lg:py-10",
          focusMode ? "mx-auto max-w-4xl px-5 sm:px-8" : "px-5 sm:px-8",
        )}
      >
        {children}
      </main>
    </div>
  );
}
