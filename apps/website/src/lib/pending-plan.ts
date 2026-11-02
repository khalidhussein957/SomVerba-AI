/**
 * Pending-plan handoff between the landing page and the post-auth
 * subscription flow. The landing "Start Pro" button routes the user
 * to `/auth/sign-up?plan=pro&interval=month`; the sign-up (and
 * sign-in) pages read the query params, stash them in sessionStorage,
 * and after successful auth the dashboard subscription page picks
 * them up for explicit review before the user starts checkout.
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
  const planKey = params.get("plan") ?? params.get("checkout");
  const intervalRaw = params.get("interval");
  if (!planKey || !/^[a-zA-Z0-9_-]{1,80}$/.test(planKey) || planKey === "free" || planKey === "team") return null;
  const interval: "month" | "year" =
    intervalRaw === "year" ? "year" : "month";
  return { planKey, interval };
}

export function planReviewUrl(plan:PendingPlan):string {
  return `/dashboard/subscription?${new URLSearchParams({checkout:plan.planKey,interval:plan.interval})}`;
}

export function authDestination(params:URLSearchParams,pending:PendingPlan|null=null):string {
  if(params.get('plan')==='free')return '/dashboard';
  const redirect=params.get('redirect');
  // Allow only same-origin paths; backslashes can be normalized into an authority.
  if(redirect?.startsWith('/')&&!redirect.startsWith('//')&&!/[\\\u0000-\u001f]/.test(redirect)&&redirect!=='/dashboard')return redirect;
  const plan=readPendingPlanFromQuery(params)??pending;
  return plan?planReviewUrl(plan):'/dashboard';
}

export function authAlternateUrl(path:string,params:URLSearchParams):string {
  const query=new URLSearchParams();const plan=readPendingPlanFromQuery(params);
  if(plan){query.set('plan',plan.planKey);query.set('interval',plan.interval);}
  else if(params.get('plan')==='free')query.set('plan','free');
  const destination=authDestination(params);
  if(destination!=='/dashboard')query.set('redirect',destination);
  return query.size?`${path}?${query}`:path;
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
      typeof parsed.planKey === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(parsed.planKey) && parsed.planKey !== 'free' && parsed.planKey !== 'team' &&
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
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed.planKey!=='string'||!['month','year'].includes(parsed.interval))return null;
    return readPendingPlanFromQuery(new URLSearchParams({plan:parsed.planKey,interval:parsed.interval}));
  } catch {
    return null;
  }
}
