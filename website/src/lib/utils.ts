import { ConvexError } from "convex/values"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * User-facing text for a caught error. Convex server errors reach the
 * client wrapped in a "[CONVEX ...] Server Error" message (and fully
 * redacted in production), so read the ConvexError's data instead and
 * fall back to `fallback` for anything we can't show.
 */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ConvexError && typeof err.data === "string") {
    return err.data
  }
  if (err instanceof Error && err.message) {
    // Plain client-side errors are already readable.
    if (!err.message.includes("[CONVEX ")) return err.message
    // Dev deployments include the original message; prod doesn't.
    const m = /Uncaught \w*Error: (.+)/.exec(err.message)
    if (m) return m[1]
  }
  return fallback
}
