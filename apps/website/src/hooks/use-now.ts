import { useSyncExternalStore } from "react";

/**
 * Returns a monotonic `Date.now()` snapshot that only changes on a
 * regular tick, subscribed via `useSyncExternalStore` so React's
 * purity rules are satisfied (the render body reads from a stable
 * store, not from the wall clock).
 *
 * Use this in place of raw `Date.now()` when computing relative
 * timestamps in JSX — e.g. "expires in 3 days". A one-minute tick
 * is fine for anything human-facing; if you need higher precision
 * pass a shorter interval, but subscribe to as few components as
 * possible.
 */
export function useNow(intervalMs: number = 60_000): number {
  return useSyncExternalStore(
    (onChange) => subscribe(intervalMs, onChange),
    () => getSnapshot(intervalMs),
    // Server snapshot must be deterministic — pick an epoch-anchor
    // that won't hydration-mismatch. Clients tick immediately on
    // mount, so this only affects the SSR paint (which won't be
    // showing "n days ago" text prominently anyway).
    () => 0,
  );
}

// One shared interval per bucket so multiple useNow() consumers on
// the same page don't each spawn their own timer.
const buckets = new Map<
  number,
  { now: number; listeners: Set<() => void>; timer: ReturnType<typeof setInterval> | null }
>();

function getBucket(intervalMs: number) {
  let bucket = buckets.get(intervalMs);
  if (!bucket) {
    bucket = { now: Date.now(), listeners: new Set(), timer: null };
    buckets.set(intervalMs, bucket);
  }
  return bucket;
}

function getSnapshot(intervalMs: number): number {
  return getBucket(intervalMs).now;
}

function subscribe(intervalMs: number, onChange: () => void): () => void {
  const bucket = getBucket(intervalMs);
  bucket.listeners.add(onChange);
  if (bucket.timer === null) {
    bucket.timer = setInterval(() => {
      bucket.now = Date.now();
      for (const listener of bucket.listeners) listener();
    }, intervalMs);
  }
  return () => {
    bucket.listeners.delete(onChange);
    if (bucket.listeners.size === 0 && bucket.timer !== null) {
      clearInterval(bucket.timer);
      bucket.timer = null;
    }
  };
}
