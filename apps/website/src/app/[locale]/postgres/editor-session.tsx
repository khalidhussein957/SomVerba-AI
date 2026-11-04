"use client";

import {useUiText} from "@/i18n/use-ui-text";
import { useEffect, useState, type ReactNode } from "react";

// A sessionStorage pointer is copied by window.open/tab duplication. A Web Lock
// is not: only its owner may replay this client's unacknowledged steps.
export function EditorSession({ base, children }: { base: string; children: (key: string, pending: (value: boolean) => void) => ReactNode }) {
  const ui = useUiText();

  const [requested, setRequested] = useState<{ key: string }>();
  const [owned, setOwned] = useState<string>();
  const [copies, setCopies] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let disposed = false;
    let release: (() => void) | undefined;
    const waiting = new AbortController();
    async function own(key: string) {
      if (disposed) return;
      try { sessionStorage.setItem(base, key); } catch { /* In-memory ownership still prevents duplicate writers. */ }
      setOwned(key);
      setMessage("");
      await new Promise<void>(resolve => { release = resolve; });
    }
    async function claim(key: string, fallback: boolean) {
      await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        if (disposed) return;
        if (!lock) {
          if (fallback) { await claim(`${base}:${crypto.randomUUID()}`, false); }
          else {
            setMessage("That recovery copy is open in another tab. Close it there; this page will resume it when available.");
            // Explicit recovery waits for ownership, including delayed browser
            // cleanup after a tab closes. Changing copies cancels this wait.
            await navigator.locks.request(key, { signal: waiting.signal }, () => own(key));
          }
          return;
        }
        await own(key);
      });
    }
    // Browser capability is only available after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!navigator.locks) { setMessage("Shared notes require a secure browser with Web Locks support."); return; }
    let key = requested?.key;
    try { key ??= sessionStorage.getItem(base) ?? undefined; } catch { /* use a fresh key */ }
    if (!key?.startsWith(`${base}:`)) key = `${base}:${crypto.randomUUID()}`;
    void claim(key, !requested).catch(() => { if (!disposed) setMessage("Could not open shared notes safely. Reload to retry."); });
    return () => { disposed = true; waiting.abort(); release?.(); };
  }, [base, requested]);
  useEffect(() => {
    const scan = () => {
      try { setCopies(Object.keys(localStorage).filter(key => key.startsWith(`${base}:`) && key !== owned)); }
      catch { setMessage("Browser recovery is unavailable. Keep this tab open until saved."); }
    };
    scan();
    const timer = setInterval(scan, 1500);
    window.addEventListener("storage", scan);
    return () => { clearInterval(timer); window.removeEventListener("storage", scan); };
  }, [base, owned]);
  function exportCopy(key: string) {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "shared-notes-recovery.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <>
    {message && <p role="alert">{message}</p>}
    {owned ? children(owned, setPending) : <p>{ui("Opening shared notes…")}</p>}
    <details className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground"><summary className="cursor-pointer py-2">{ui("Shared notes recovery copies (")}{copies.length})</summary>
      {pending && <p>{ui("Save your current notes before opening another copy. You can export them while saving is unavailable.")}</p>}
      {copies.map(key => <div key={key} className="my-2 flex flex-wrap items-center gap-3"><span className="break-all">{ui("Recovery ")}{key.split(":").at(-1)}</span>
        <button disabled={pending} onClick={() => { setOwned(undefined); setRequested({ key }); }}>{ui("Open shared notes recovery")}</button>
        <button onClick={() => exportCopy(key)}>{ui("Export shared notes recovery")}</button></div>)}
    </details>
  </>;
}
