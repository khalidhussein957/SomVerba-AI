"use client";

import {usePathname} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { useEffect } from "react";

/**
 * Smoothly scrolls to the element referenced by the URL hash after route
 * changes. CSS `scroll-behavior: smooth` handles same-page anchor clicks;
 * this hook adds the same behavior for cross-page navigation
 * (e.g. /about → /#pricing).
 */
export function HashScroller() {
  const pathname = usePathname();
  // Track any router change so we re-run when the URL updates.
  useSearchParams();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.slice(1);
    if (!hash) return;

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    // Give React a beat to mount the section before we look for it.
    const raf = window.requestAnimationFrame(() => {
      const target = document.getElementById(hash);
      if (!target) return;
      target.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pathname]);

  return null;
}
