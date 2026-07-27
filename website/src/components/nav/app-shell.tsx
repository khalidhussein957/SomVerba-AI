"use client";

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
  // Hydrate persisted panel prefs once we mount on the client. Kept
  // here (not in the root layout) so landing/auth pages don't pay for
  // a localStorage read they'll never use.
  useEffect(() => {
    hydrateUIStore();
  }, []);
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
