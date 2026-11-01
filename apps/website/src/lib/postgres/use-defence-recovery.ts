"use client";
import { useEffect, useState } from "react";

// Each tab owns its recovery; successful old requests may only clear their own value.
export function useDefenceRecovery<T>(key: string, valid: (value: unknown) => value is T) {
  const [state, setState] = useState<{ value?: T; persisted?: string; failed: boolean }>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return { failed: false };
      const value: unknown = JSON.parse(raw);
      if (!valid(value)) throw new Error("Invalid recovery");
      return { value, persisted: raw, failed: false };
    } catch { return { failed: true }; }
  });
  useEffect(() => {
    if (!state.value) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state.value]);
  function update(value: T) {
    try {
      const persisted = JSON.stringify(value);
      sessionStorage.setItem(key, persisted);
      setState({ value, persisted, failed: false });
    } catch { setState(current => ({ value, persisted: current.persisted, failed: true })); }
  }
  function clear(saved?: T) {
    let failed = false;
    try {
      const stored = sessionStorage.getItem(key);
      // A quota failure may leave this editor's earlier draft behind.
      if (saved === undefined || stored === JSON.stringify(saved) ||
          (JSON.stringify(state.value) === JSON.stringify(saved) && stored === state.persisted)) sessionStorage.removeItem(key);
    } catch { failed = true; }
    setState(current => saved === undefined || JSON.stringify(current.value) === JSON.stringify(saved)
      ? { failed } : current);
  }
  return { ...state, update, clear };
}
