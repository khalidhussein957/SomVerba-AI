/**
 * Pending-plan handoff between the landing page and the post-auth
 * subscription flow. The landing "Start Pro" button routes the user
 * to `/auth/sign-up?plan=pro&interval=month`; the sign-up (and
 * sign-in) pages read the query params, stash them in sessionStorage,
 * and after successful auth the dashboard subscription page picks
 * them up and starts a SNAP checkout automatically.
 *
 * sessionStorage (not localStorage) so the intent expires when the
 * tab closes — a user who abandoned mid-signup shouldn't be pulled
 * into checkout the next time they visit.
 */

const KEY = "somverba:pending-plan:v1";

export type PendingPlan = {
  planKey: string;
  interval: "month" | "year";
};

export function readPendingPlanFromQuery(
  params: URLSearchParams,
): PendingPlan | null {
  const planKey = params.get("plan");
  const intervalRaw = params.get("interval");
  if (!planKey || planKey === "free") return null;
  const interval: "month" | "year" =
    intervalRaw === "year" ? "year" : "month";
  return { planKey, interval };
}

/** Client-only. Safe no-op on the server. */
export function stashPendingPlan(plan: PendingPlan): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(plan));
  } catch {
    /* private mode or full storage — non-fatal */
  }
}

export function takePendingPlan(): PendingPlan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(KEY);
    const parsed = JSON.parse(raw) as PendingPlan | null;
    if (
      parsed !== null &&
      typeof parsed.planKey === "string" &&
      (parsed.interval === "month" || parsed.interval === "year")
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function peekPendingPlan(): PendingPlan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    return JSON.parse(raw) as PendingPlan | null;
  } catch {
    return null;
  }
}
