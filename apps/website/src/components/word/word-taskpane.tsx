"use client";

import Script from "next/script";
import {useEffect, useRef, useState} from "react";
import {useMutation} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {applyWordSuggestion, readWordSelection, releaseWordSelection, UncertainWordWriteError, type CapturedSelection, type WordRuntime} from "./word-bridge";
import {wordApi, WordApiError} from "./word-api";
import {preserveOfficeHistory} from "./office-history";

type OfficeRuntime = {
  onReady(): Promise<{host?: string}>;
  context: {requirements: {isSetSupported(name: string, version: string): boolean}; ui?: {openBrowserWindow(url: string): void}};
};
type OfficeWindow = Window & {Office?: OfficeRuntime; Word?: WordRuntime};
type Session = {token: string; expiresAt: number; name: string};
type Intent = "improve" | "fix" | "rewrite" | "shorten";
const message = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

export function WordTaskpane() {
  const [host, setHost] = useState<"loading" | "ready" | "unavailable">("loading");
  const [loadOffice, setLoadOffice] = useState(false);
  const restoreHistory = useRef<(() => void) | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [code, setCode] = useState("");
  const [selection, setSelection] = useState<CapturedSelection | null>(null);
  const [intent, setIntent] = useState<Intent>("improve");
  const [suggestion, setSuggestion] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const epoch = useRef(0);
  const captured = useRef<CapturedSelection | null>(null);
  const request = useRef<{key: string; id: string} | null>(null);
  const mounted = useRef(true);
  const word = () => {const runtime = (window as OfficeWindow).Word; if (!runtime) throw new Error("Open SomVerba from the Word add-ins menu."); return runtime;};
  const clearSelection = () => {
    const previous = captured.current; captured.current = null; setSelection(null); setSuggestion(""); request.current = null;
    if (previous) void releaseWordSelection(word(), previous).catch(() => {});
  };
  useEffect(() => {
    mounted.current = true;
    restoreHistory.current = preserveOfficeHistory(window.history);
    // Keep SSR inputs disabled and Office.js unloaded until the browser history
    // wrappers are captured. This one hydration render is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadOffice(true);
    const timer = setTimeout(() => setHost(current => current === "loading" ? "unavailable" : current), 15_000);
    return () => {mounted.current = false; epoch.current++; clearTimeout(timer); restoreHistory.current?.(); const previous = captured.current; if (previous) void releaseWordSelection(word(), previous).catch(() => {});};
  }, []);
  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {if (Date.now() >= session.expiresAt) {epoch.current++; setSession(null); clearSelection(); setError("Your connection expired. Connect again to continue.");}}, 30_000);
    return () => clearInterval(timer);
  }, [session]);

  const initialize = async () => {
    // Restore synchronously, before waiting for Office host initialization.
    restoreHistory.current?.();
    try {
      const office = (window as OfficeWindow).Office;
      if (!office) throw new Error("Office is unavailable");
      const info = await office.onReady();
      if (mounted.current) setHost(info.host === "Word" && office.context.requirements.isSetSupported("WordApi", "1.1") ? "ready" : "unavailable");
    } catch {if (mounted.current) setHost("unavailable");}
  };
  const connect = useMutation({mutationFn: async () => {
    const ticket = epoch.current;
    const result = await wordApi<{token: string; expiresAt: number}>("exchange", null, {code: code.trim(), extensionId: null});
    try {
      const user = await wordApi<{name: string}>("user", result.token);
      if (mounted.current && ticket === epoch.current) {setSession({...result, name: user.name}); setCode(""); setError(""); setNotice("");}
      else await wordApi("revoke", result.token, {});
    } catch (error) {
      await wordApi("revoke", result.token, {}).catch(() => {});
      throw error;
    }
  }, onError: e => setError(message(e))});
  const disconnect = useMutation({mutationFn: async () => {
    if (!session) return;
    await wordApi("revoke", session.token, {});
    epoch.current++; setSession(null); clearSelection(); setError(""); setNotice("Disconnected.");
  }, onError: e => setError(`Could not revoke the connection. ${message(e)} Close this pane to forget it locally, or revoke connections in your account settings.`)});
  const read = useMutation({mutationFn: async () => {
    const ticket = epoch.current;
    const next = await readWordSelection(word());
    if (!mounted.current || ticket !== epoch.current) {await releaseWordSelection(word(), next); return;}
    // Reading is not a new AI request. Generate compares token, task and text
    // before deciding whether the unresolved request ID can be reused.
    const previousRequest = request.current;
    clearSelection(); request.current = previousRequest; epoch.current++; captured.current = next; setSelection(next); setError(""); setNotice("");
    return next;
  }, onError: e => setError(message(e))});
  const generate = useMutation({retry: false, mutationFn: async (input?: {selection: CapturedSelection; intent: Intent}) => {
    const passage = input?.selection ?? selection;
    const task = input?.intent ?? intent;
    if (!session || !passage) return;
    setSuggestion(""); setError("");
    const ticket = epoch.current;
    const key = `${session.token}:${task}:${passage.text}`;
    if (request.current?.key !== key) request.current = {key, id: crypto.randomUUID()};
    try {
      const result = await wordApi<{text: string}>("rewrite", session.token, {requestId: request.current.id, text: passage.text, intent: task});
      if (!result || typeof result.text !== "string" || !result.text.trim()) {
        throw new WordApiError(200, "SomVerba returned an incomplete suggestion. Please retry.");
      }
      if (mounted.current && ticket === epoch.current) {request.current = null; setSuggestion(result.text); setError(""); setNotice("");}
    } catch (error) {
      if (mounted.current && ticket === epoch.current && error instanceof WordApiError) {
        // Only a confirmed, persisted failure permits a new chargeable request.
        // Network failures and pending/unknown responses retain the retry ID.
        if (error.code === "AI_REQUEST_FAILED") request.current = null;
        if (error.status === 401) {epoch.current++; setSession(null); clearSelection();}
      }
      throw error;
    }
  }, onError: e => setError(message(e))});
  const apply = useMutation({mutationFn: async (location: "Replace" | "After") => {
    if (!selection || !suggestion) return;
    await applyWordSuggestion(word(), selection, suggestion, location);
    clearSelection(); setError(""); setNotice(location === "Replace" ? "Original selection replaced. You can undo this in Word." : "Suggestion inserted after the original selection. You can undo this in Word.");
  }, onError: e => {if (e instanceof UncertainWordWriteError) clearSelection(); setError(message(e));}});
  const busy = connect.isPending || disconnect.isPending || read.isPending || generate.isPending || apply.isPending;
  const quickAction = async (task: Intent) => {
    if (busy) return;
    try {
      const next = await read.mutateAsync();
      if (next) {setIntent(task); generate.mutate({selection: next, intent: task});}
    } catch { /* The read mutation displays the error; never send stale text. */ }
  };

  return <main className="mx-auto min-h-dvh w-full max-w-lg bg-card p-4 text-card-foreground">
    {loadOffice && <Script src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js" strategy="afterInteractive" onReady={() => void initialize()} onError={() => {restoreHistory.current?.(); setHost("unavailable");}} />}
    <header className="border-b pb-4"><h1 className="text-lg font-semibold tracking-tight">Writing assistant</h1><p className="mt-1 text-sm text-muted-foreground">Select a passage in Word. Choose how to improve it.</p></header>
    {host === "loading" && <p role="status" className="mt-5 text-sm">Connecting to Word…</p>}
    {host === "unavailable" && <p role="alert" className="mt-5 text-sm">Open this add-in in Microsoft Word with Word API 1.1 support. If you are already in Word, check your connection and reopen the pane.</p>}
    {error && <p role="alert" className="mt-5 rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="mt-5 text-sm">{notice}</p>}
    {!session ? <section className="mt-6 space-y-4" aria-labelledby="connect-title">
      <h2 id="connect-title" className="font-semibold">Connect your account</h2>
      <p className="text-sm text-muted-foreground">Sign in to SomVerba in your browser and create a one-time connection code. Paste it below.</p>
      <a href="/en/extension/connect?client=word" target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-primary underline underline-offset-4" onClick={event => {const ui = (window as OfficeWindow).Office?.context.ui; if (ui?.openBrowserWindow) {event.preventDefault(); ui.openBrowserWindow(new URL("/en/extension/connect?client=word", window.location.origin).href);}}}>Get a connection code</a>
      <form className="space-y-3" onSubmit={event => {event.preventDefault(); setError(""); connect.mutate();}}>
        <label htmlFor="word-code" className="block text-sm font-medium">Connection code</label>
        <Input id="word-code" type="password" autoComplete="off" spellCheck={false} value={code} onChange={event => setCode(event.target.value)} disabled={!loadOffice || busy} />
        <Button type="submit" className="w-full" disabled={!loadOffice || busy || !/^[a-f0-9]{64}$/.test(code.trim())}>{connect.isPending ? "Connecting…" : "Connect"}</Button>
      </form>
      <p className="text-xs text-muted-foreground">This pane remembers your connection only until it closes or refreshes.</p>
    </section> : <>
      <details className="border-b py-3 text-xs text-muted-foreground"><summary className="cursor-pointer break-words">Connected as {session.name}</summary><Button size="sm" variant="ghost" disabled={busy} onClick={() => disconnect.mutate()}>Disconnect</Button></details>
      <section className="space-y-3 pt-4" aria-labelledby="selection-title">
        <h2 id="selection-title" className="text-sm font-semibold">Edit selected text</h2>
        <div className="grid grid-cols-2 gap-2" aria-label="Writing actions">
          {([['improve', 'Improve clarity'], ['fix', 'Fix grammar'], ['rewrite', 'Rewrite'], ['shorten', 'Shorten']] as const).map(([task, label]) => <Button key={task} variant="outline" className="h-11 whitespace-normal text-sm" disabled={host !== 'ready' || busy} onClick={() => void quickAction(task)}>{label}</Button>)}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Each action sends only your selected passage to AI. Nothing changes in Word until you apply it.</p>
        {(read.isPending || generate.isPending) && <p role="status" className="text-sm">{read.isPending ? 'Reading your selection…' : 'Preparing your suggestion…'}</p>}
        <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Preview selection without AI</summary><Button variant="ghost" className="mt-2 w-full" disabled={host !== "ready" || busy} onClick={() => read.mutate()}>{read.isPending ? "Reading…" : "Read selection"}</Button></details>
        {selection && <details open={!suggestion} className="space-y-3"><summary className="cursor-pointer text-sm text-muted-foreground">Captured passage</summary><label htmlFor="word-selection" className="block text-xs font-medium text-muted-foreground">Original selection</label><textarea id="word-selection" readOnly value={selection.text} rows={3} className="w-full resize-y rounded-md border bg-muted/30 p-3 text-sm leading-relaxed" />
          <Button className="w-full" disabled={busy} onClick={() => generate.mutate()}>{generate.isPending ? "Generating…" : "Generate suggestion"}</Button>
          <p className="text-xs text-muted-foreground">Uses your existing SomVerba plan and AI credits. Check factual claims before applying.</p></details>}
      </section>
      {suggestion && <section className="mt-6 space-y-3 border-t pt-5" aria-labelledby="suggestion-title"><h2 id="suggestion-title" className="font-semibold">Review the suggestion</h2><textarea aria-label="Suggestion" value={suggestion} onChange={event => setSuggestion(event.target.value)} disabled={busy} rows={5} className="w-full resize-y rounded-md border bg-card p-3 text-sm leading-relaxed" /><p className="text-xs text-muted-foreground">Changes apply to the original captured passage, even if you move the cursor. Plain text replacement may change its formatting.</p><Button className="w-full" disabled={busy || !suggestion.trim()} onClick={() => apply.mutate("Replace")}>Replace original selection</Button><Button variant="outline" className="w-full" disabled={busy || !suggestion.trim()} onClick={() => apply.mutate("After")}>Insert after original selection</Button></section>}
    </>}
  </main>;
}
