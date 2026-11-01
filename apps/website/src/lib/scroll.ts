/**
 * Smoothly scrolls the window to the top and clears any hash from the URL,
 * respecting `prefers-reduced-motion`. Safe to call from any client event.
 */
export function scrollToTop() {
  if (typeof window === "undefined") return;
  const prefersReduced = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  window.scrollTo({
    top: 0,
    behavior: prefersReduced ? "auto" : "smooth",
  });
  // Drop the hash so the next click on the same anchor re-triggers a scroll.
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname);
  }
}
