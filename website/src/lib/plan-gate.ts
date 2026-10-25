/**
 * Client-side plan-gate helper. The server (`server/postgres/ai.ts`)
 * remains the authoritative check — this exists so the UI can grey
 * out or hide actions the caller can't run, avoiding a thrown error
 * on click.
 *
 * Returns `locked: false` while `allowedIntents` is still loading so
 * the caller can distinguish "definitely not allowed" from
 * "unknown yet" without over-locking the UI mid-hydration.
 */

export type PlanGateResult = {
  locked: boolean;
  /** Human-readable reason to surface as a tooltip / toast. */
  reason: string | null;
};

export function checkPlanGate(
  allowedIntents: string[] | null | undefined,
  intent: string,
  planName?: string | null,
): PlanGateResult {
  if (allowedIntents === null || allowedIntents === undefined) {
    return { locked: false, reason: null };
  }
  if (allowedIntents.includes(intent)) {
    return { locked: false, reason: null };
  }
  return {
    locked: true,
    reason: `"${intent}" isn't on the ${planName ?? "current"} plan — upgrade to unlock.`,
  };
}
