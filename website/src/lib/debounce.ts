import { useEffect, useRef } from "react";

/**
 * Fire `fn` at most every `waitMs` milliseconds, after activity stops.
 * The returned function is stable across renders; `fn` may be captured
 * from a stale closure inside long timers, which is fine for our
 * autosave use case (we always want the latest args, and the fn itself
 * only closes over stable Convex mutation handles).
 */
export function useDebouncedCallback<Args extends unknown[]>(
  fn: (...args: Args) => void,
  waitMs: number,
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fnRef = useRef(fn);

  // Keep the ref pointing at the latest fn without touching it during
  // render (which the react-hooks/refs rule flags).
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (...args: Args) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      fnRef.current(...args);
    }, waitMs);
  };
}
