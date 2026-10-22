"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { ProposalDraftValue } from "@convex/proposalDraft";
import { proposalValueKey, proposalStorageKey, readProposalRecovery, resumeProposal, openProposalRecovery, listProposalRecoveries, writeProposalRecovery, type DraftRecovery } from "@/lib/proposal-storage";
import { errorMessage } from "@/lib/utils";

export function useProposalAutosave(projectId: Id<"academicProjects">, userId: string, server: DraftRecovery | undefined, fallback: ProposalDraftValue) {
  const save = useMutation(api.academicProjects.saveProposalDraft);
  const base = proposalStorageKey(userId, projectId);
  const [initial] = useState(() => {
    const session = crypto.randomUUID();
    const key = `${base}:session:${session}`;
    try {
      const opened = openProposalRecovery(localStorage, sessionStorage, base, session);
      const resumed = resumeProposal(server, opened.local, fallback);
      let warning = opened.warning;
      if (!resumed.dirty && !resumed.conflict) {
        try { sessionStorage.setItem(base, opened.key); } catch { warning = "Browser recovery is unavailable. Keep this page open until your draft is saved to the project."; }
      }
      return { ...resumed, key: opened.key, warning };
    } catch { return { ...resumeProposal(server, null, fallback), key, warning: "Browser recovery is unavailable. Keep this page open until your draft is saved to the project." }; }
  });
  const key = initial.key;
  const [recoveries, setRecoveries] = useState(() => {
    try { return listProposalRecoveries(localStorage, base, key); } catch { return []; }
  });
  useEffect(() => {
    const refresh = () => { try { setRecoveries(listProposalRecoveries(localStorage, base, key)); } catch { /* Browser storage is unavailable. */ } };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [base, key]);
  const [value, setValue] = useState(initial.value);
  const [message, setMessage] = useState(initial.warning ?? (initial.conflict ? "A newer draft was saved elsewhere. Your browser edits are preserved. Copy any edits you need before loading the saved draft." : initial.dirty ? "Saving recovered edits…" : "Draft ready. Changes save automatically."));
  const current = useRef(initial.value);
  const version = useRef(initial.version);
  const blocked = useRef(initial.conflict);
  const saved = useRef(initial.dirty ? "" : proposalValueKey(initial.value));
  const queue = useRef(Promise.resolve());
  const pending = useRef(false);
  const latestServer = useRef(server);
  const [settled, setSettled] = useState(0);
  const switchingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [switching, setSwitching] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    latestServer.current = server;
    // A subscription can announce our own write before its promise resolves.
    // Reconcile only after that request acknowledges its version.
    if (pending.current || switchingRef.current || !server || server.version <= version.current) return;
    const nextKey = proposalValueKey(server.value);
    const currentKey = proposalValueKey(current.current);
    if (currentKey !== saved.current && currentKey !== nextKey) {
      blocked.current = true;
      setMessage("A newer draft was saved elsewhere. Your browser edits are preserved. Copy any edits you need before loading the saved draft.");
      return;
    }
    version.current = server.version;
    saved.current = nextKey;
    current.current = server.value;
    blocked.current = false;
    setValue(server.value);
    try {
      localStorage.removeItem(key);
      sessionStorage.setItem(base, key);
    } catch { /* The newly adopted server draft is already durable. */ }
    setMessage("Draft saved to project.");
  }, [server, settled, retry, base, key]);
  function recover(next: ProposalDraftValue) {
    try { writeProposalRecovery(localStorage, sessionStorage, base, key, { version: version.current, value: next }); return true; }
    catch { setMessage("Browser recovery is unavailable. Keep this page open until the draft is saved to the project."); return false; }
  }
  function update(patch: Partial<ProposalDraftValue>) {
    if (!mounted.current || switchingRef.current) return;
    const next = { ...current.current, ...patch };
    current.current = next;
    const recovered = recover(next); // Synchronous: refresh/navigation before the debounce cannot lose the edit.
    setValue(next);
    if (!blocked.current && recovered) setMessage(!pending.current && saved.current === proposalValueKey(next)
      ? "Draft ready. Changes save automatically." : "Saving draft…");
  }
  useEffect(() => {
    if (blocked.current || saved.current === proposalValueKey(value)) return;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (!mounted.current || blocked.current || (latestServer.current?.version ?? 0) > version.current) return;
        try {
          // Drain the latest edits, including a revert made while an older save was pending.
          while (mounted.current && !blocked.current && saved.current !== proposalValueKey(current.current)) {
            const snapshot = current.current;
            pending.current = true;
            try { version.current = await save({ projectId, expectedVersion: version.current, value: snapshot }); }
            finally {
              pending.current = false;
              if (mounted.current) setSettled(n => n + 1);
            }
            saved.current = proposalValueKey(snapshot);
            if (!mounted.current || switchingRef.current) return;
            // Let reconciliation handle a newer remote write before sending
            // another snapshot or claiming that our current edits are saved.
            if ((latestServer.current?.version ?? 0) > version.current) return;
            if (saved.current !== proposalValueKey(current.current)) {
              try { writeProposalRecovery(localStorage, sessionStorage, base, key, { version: version.current, value: current.current }); } catch { /* Keep edits in memory while syncing. */ }
            }
          }
          try {
            const recovery = readProposalRecovery(localStorage.getItem(key));
            if (recovery && proposalValueKey(recovery.value) === saved.current) localStorage.removeItem(key);
          } catch { /* The server copy is saved. */ }
          if (!mounted.current || switchingRef.current) return;
          try { sessionStorage.setItem(base, key); } catch { /* Server copy is authoritative. */ }
          setMessage("Draft saved to project.");
        } catch (e) {
          if (!mounted.current || switchingRef.current) return;
          blocked.current = true;
          setMessage(errorMessage(e, "Draft could not sync. Your browser copy is preserved."));
        }
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [value, retry, save, projectId, key, base]);
  async function switchDraft(recoveryKey?: string) {
    if (!mounted.current || switchingRef.current) return;
    // Stop timers, queued saves and late generation callbacks before awaiting the
    // one request that may already have reached the server. Never claim to cancel it.
    switchingRef.current = true;
    blocked.current = true;
    setSwitching(true);
    setMessage("Waiting for the pending save before loading the selected draft…");
    await queue.current;
    if (!mounted.current) return;
    try {
      if (recoveryKey) {
        if (!readProposalRecovery(localStorage.getItem(recoveryKey))) throw new Error("That recovery copy is no longer available. Your current edits are preserved.");
        sessionStorage.setItem(base, recoveryKey);
      } else {
        // Point to an empty private slot so reload reads the authoritative server.
        sessionStorage.setItem(base, key);
        localStorage.removeItem(key);
      }
      window.location.reload();
    } catch (e) {
      switchingRef.current = false;
      setSwitching(false);
      setMessage(errorMessage(e, "Could not switch drafts. Your current edits are preserved."));
    }
  }
  function loadSaved() { return switchDraft(); }
  function retrySave() { if (mounted.current && !switchingRef.current) { blocked.current = false; setRetry(n => n + 1); } }
  function restoreRecovery(recoveryKey: string) {
    if (!recoveries.some(copy => copy.key === recoveryKey)) return;
    return switchDraft(recoveryKey);
  }
  return { value, update, message, loadSaved, retrySave, recoveries, restoreRecovery, switching };
}
