import { useEffect, useMemo, useRef } from "react";

/**
 * Fire `fn` at most every `waitMs` milliseconds, after activity stops.
 * The returned object exposes:
 *   - `call(args)`: schedule/reset the timer with the given args
 *   - `flush()`  : if a call is pending, run it now (and clear the timer)
 *   - `cancel()` : if a call is pending, drop it
 *   - `pending()`: whether a call is scheduled
 *
 * Both flush and cancel let callers (e.g. the editor's restore flow)
 * ensure a pending save has landed — or been thrown away — before
 * running a mutation that would otherwise race with it.
 */
export type DebouncedCallable<Args extends unknown[]> = {
  (...args: Args): void;
  flush: () => void;
  cancel: () => void;
  pending: () => boolean;
};

export function useDebouncedCallback<Args extends unknown[]>(
  fn: (...args: Args) => void,
  waitMs: number,
): DebouncedCallable<Args> {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingArgsRef = useRef<Args | null>(null);
  const fnRef = useRef(fn);

  // Keep the ref pointing at the latest fn without touching it during
  // render (which the react-hooks/refs rule flags).
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  // On unmount, stop the timer but keep the pending args: callers that
  // must not lose work (autosave) call `flush()` from their own unmount
  // cleanup, which still sees them. Callers that don't simply drop them.
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return useMemo(() => {
    const debounced = (...args: Args) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      pendingArgsRef.current = args;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const a = pendingArgsRef.current;
        pendingArgsRef.current = null;
        if (a) fnRef.current(...a);
      }, waitMs);
    };
    debounced.flush = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const a = pendingArgsRef.current;
      pendingArgsRef.current = null;
      if (a) fnRef.current(...a);
    };
    debounced.cancel = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingArgsRef.current = null;
    };
    debounced.pending = () => pendingArgsRef.current !== null;
    return debounced;
  }, [waitMs]);
}
