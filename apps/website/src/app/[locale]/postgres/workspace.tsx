"use client";

import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useEffect, useState } from "react";
import {useSearchParams} from "next/navigation";
import {Link as Link} from "@/i18n/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PostgresQueryProvider, request, usePostgresProject, useSavePostgresDraft } from "@/lib/postgres/client";
import type { Project } from "@/lib/postgres/contracts";
import { useDraftAutosave } from "@/lib/use-draft-autosave";
import { proposalValueKey } from "@/lib/proposal-storage";
import { PostgresEditor } from "./editor";
import { DefenceBook } from "./defence-book";
import type { ProposalDraftValue } from "../../../../../../shared/proposal-draft";

type Session = { user: { id: string; name: string; email: string } };
type AuthOptions = { google: boolean; github: boolean };
export async function canLeaveChapter() {
  return !document.querySelector('[data-chapter-recovery-failed="true"]') || await confirmAction("Defence recovery is unavailable. Leave this page and lose any unsaved chapter or evidence edits?");
}
export function MigrationWorkspace(options: AuthOptions) {
  return <PostgresQueryProvider><Workspace {...options} /></PostgresQueryProvider>;
}
function Workspace(options: AuthOptions) {
  const ui = useUiText();

  const cache = useQueryClient();
  const session = useQuery({ queryKey: ["postgres-session"], queryFn: () => request<Session | null>("auth/get-session"), retry: false });
  const signOut = useMutation({ mutationFn: () => request("auth/sign-out", {}), onSuccess: async () => {
    await cache.cancelQueries();
    cache.removeQueries({ predicate: query => query.queryKey[0] !== "postgres-session" });
    cache.setQueryData(["postgres-session"], null);
    window.history.replaceState(null, "", "/postgres");
  } });
  return <main className="mx-auto w-full max-w-5xl space-y-6 p-6 [&_input]:rounded [&_input]:border [&_input]:p-2 [&_textarea]:w-full [&_textarea]:rounded [&_textarea]:border [&_textarea]:p-2 [&_button]:rounded [&_button]:border [&_button]:px-3 [&_button]:py-2 [&_button:disabled]:opacity-50">
    <h1 className="text-2xl font-semibold">{ui("SomVerba migration workspace")}</h1>
    <p>{ui("PostgreSQL preview for proposals, chapter approvals, research reports and shared notes. Existing projects and remaining features are still available in the main app.")}</p>
    <Link href="/dashboard/postgres-documents">{ui("Open standalone documents")}</Link>
    <Link href="/postgres/teams">{ui("Teams and research library")}</Link>
    {session.isPending ? <p role="status">{ui("Loading session…")}</p> : session.error && !session.data ? <p role="alert">{session.error.message}</p> : !session.data ? <AuthPanel {...options} /> : <>
      <div className="flex items-center justify-between"><p>{ui("Signed in as ")}{session.data.user.name}</p><button onClick={async () => { if (await canLeaveChapter()) signOut.mutate(); }} disabled={signOut.isPending}>{ui("Sign out")}</button></div>
      {signOut.error && <p role="alert">{signOut.error.message}</p>}
      <Projects userId={session.data.user.id} />
    </>}
  </main>;
}
export function AuthPanel(options: AuthOptions & { callbackURL?: string }) {
  const ui = useUiText();

  const cache = useQueryClient();
  const [mode, setMode] = useState<"sign-in" | "sign-up" | "verify" | "reset">("sign-in");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [name, setName] = useState(""); const [otp, setOtp] = useState("");
  const [message, setMessage] = useState("");
  const action = useMutation({ mutationFn: async (kind: string) => {
    if (kind === "send-reset") return request("auth/email-otp/request-password-reset", { email });
    if (kind === "send-verify") return request("auth/email-otp/send-verification-otp", { email, type: "email-verification" });
    if (kind === "verify") return request("auth/email-otp/verify-email", { email, otp });
    if (kind === "reset") return request("auth/email-otp/reset-password", { email, otp, password });
    if (kind === "sign-up") return request("auth/sign-up/email", { email, password, name });
    if (kind === "sign-in") return request("auth/sign-in/email", { email, password });
    const result = await request<{ url: string }>("auth/sign-in/social", { provider: kind, callbackURL: options.callbackURL ?? "/postgres" });
    window.location.assign(result.url);
  }, onSuccess: (_, kind) => {
    if (kind === "sign-up") { setMode("verify"); setMessage("Check your email for the verification code."); }
    else if (kind === "verify" || kind === "reset") { setMode("sign-in"); setMessage("You can now sign in."); }
    else if (kind.startsWith("send-")) setMessage("If the account is eligible, a code has been sent.");
    if (kind === "sign-in" || kind === "verify") { void cache.invalidateQueries({ queryKey: ["postgres-session"] }); }
  } });
  return <section className="space-y-4">
    <nav className="flex gap-2">{(["sign-in", "sign-up", "verify", "reset"] as const).map(value => <button key={value} onClick={() => { setMode(value); action.reset(); setMessage(""); }}>{value}</button>)}</nav>
    <form className="grid max-w-md gap-3" onSubmit={event => { event.preventDefault(); action.mutate(mode); }}>
      {mode === "sign-up" && <label>{ui("Name ")}<input required value={name} onChange={e => setName(e.target.value)} /></label>}
      <label>{ui("Email ")}<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      {mode !== "verify" && <label>{mode === "reset" ? ui("New password") : ui("Password")} <input type="password" minLength={10} required value={password} onChange={e => setPassword(e.target.value)} /></label>}
      {(mode === "verify" || mode === "reset") && <><label>{ui("Verification code ")}<input required value={otp} onChange={e => setOtp(e.target.value)} /></label><button type="button" disabled={action.isPending} onClick={() => action.mutate(mode === "reset" ? "send-reset" : "send-verify")}>{ui("Send code")}</button></>}
      <button disabled={action.isPending} type="submit">{ui("Continue")}</button>
    </form>
    {options.google && <button onClick={() => action.mutate("google")}>{ui("Continue with Google")}</button>}
    {options.github && <button onClick={() => action.mutate("github")}>{ui("Continue with GitHub")}</button>}
    {message && <p role="status">{message}</p>}{action.error && <p role="alert">{action.error.message}</p>}
  </section>;
}
function Projects({ userId }: { userId: string }) {
  const ui = useUiText();

  const cache = useQueryClient();
  const selected = useSearchParams().get("project") ?? "";
  const [title, setTitle] = useState(""); const [rules, setRules] = useState(""); const [chapters, setChapters] = useState<5 | 7>(5);
  const list = useQuery({ queryKey: ["postgres", userId, "projects"], queryFn: () => request<Project[]>("projects") });
  const create = useMutation({ mutationFn: () => request<Project>("projects", { title, rules, chapters }), onSuccess: project => { void cache.invalidateQueries({ queryKey: ["postgres", userId, "projects"] }); open(project.id); } });
  async function open(id: string) { if (await canLeaveChapter()) window.history.replaceState(null, "", `/postgres?project=${encodeURIComponent(id)}`); }
  if (selected) return <><button onClick={() => open("")}>{ui("All projects")}</button><ProjectView key={selected} id={selected} userId={userId} /></>;
  return <section className="space-y-4">
    <form className="grid gap-3" onSubmit={e => { e.preventDefault(); create.mutate(); }}>
      <label>{ui("Title ")}<input required maxLength={500} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>{ui("University rules ")}<textarea required maxLength={12000} value={rules} onChange={e => setRules(e.target.value)} /></label>
      <label>{ui("Chapters ")}<select value={chapters} onChange={e => setChapters(Number(e.target.value) as 5 | 7)}><option value={5}>5</option><option value={7}>7</option></select></label>
      <button disabled={create.isPending}>{ui("Create project")}</button>
    </form>
    {(list.error || create.error) && <p role="alert">{(list.error || create.error)?.message}</p>}
    {list.data?.map(project => <p key={project.id}><button onClick={() => open(project.id)}>{project.title}</button></p>)}
  </section>;
}
function ProjectView({ id, userId }: { id: string; userId: string }) {
  const ui = useUiText();

  const query = usePostgresProject(userId, id);
  const [email, setEmail] = useState("");
  const share = useMutation({ mutationFn: () => request(`projects/${id}/share`, { email, role: "editor" }) });
  if (query.error && !query.data) return <p role="alert">{query.error.message}</p>;
  if (!query.data) return <p role="status">{ui("Loading project…")}</p>;
  return <section className="space-y-6"><h2 className="text-xl">{query.data.title}</h2><p>{query.data.rules}</p>
    {query.error && <p role="alert">{ui("Connection interrupted. Keep this page open to preserve unsaved edits.")}</p>}
    {query.data.role === "admin" && <form className="flex gap-2" onSubmit={e => { e.preventDefault(); share.mutate(); }}>
      <label>{ui("Collaborator email ")}<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label><button disabled={share.isPending}>{ui("Share")}</button>
      {share.error && <p role="alert">{share.error.message}</p>}{share.isSuccess && <p role="status">{ui("Shared with collaborator.")}</p>}
    </form>}
    <Proposal key={id} userId={userId} project={query.data} />
    <DefenceBook userId={userId} project={query.data} />
    <h2 className="text-xl">{ui("Shared notes")}</h2><PostgresEditor userId={userId} project={query.data} />
  </section>;
}
function Proposal({ userId, project }: { userId: string; project: Project }) {
  const ui = useUiText();

  const cache = useQueryClient();
  const confirmPlan = useMutation({ mutationFn: () => request(`projects/${project.id}/confirm-plan`, {
    expectedRevision: project.revision, expectedDraftVersion: project.draft?.version, reviewed: true,
  }), onSuccess: () => cache.invalidateQueries({ queryKey: ["postgres", userId] }) });
  const save = useSavePostgresDraft(userId, project.id);
  const fallback: ProposalDraftValue = { baseRevision: project.revision, context: "", studyType: "empirical", pairs: [{ objective: "", question: "" }], methodology: "", chapterTitles: Array.from({ length: project.chapters }, (_, i) => `Chapter ${i + 1}`) };
  const draft = useDraftAutosave(project.id, userId, project.draft ?? undefined, fallback, save.mutateAsync);
  const disabled = draft.switching || project.role === "viewer" || project.archived;
  const [reviewed, setReviewed] = useState<string>();
  const reviewKey = JSON.stringify([project.revision, draft.value]);
  const [previousReviewKey, setPreviousReviewKey] = useState(reviewKey);
  if (previousReviewKey !== reviewKey) {
    setPreviousReviewKey(reviewKey);
    setReviewed(undefined);
  }
  function edit(patch: Partial<ProposalDraftValue>) { setReviewed(undefined); draft.update(patch); }
  const retrySave = draft.retrySave;
  useEffect(() => { window.addEventListener("online", retrySave); return () => window.removeEventListener("online", retrySave); }, [retrySave]);
  return <section className="space-y-3"><h2 className="text-xl">{ui("Proposal draft")}</h2>
    <p role="status" data-testid="draft-status">{draft.message}</p>
    <fieldset disabled={disabled} className="space-y-3">
      <label>{ui("Research context")}<textarea maxLength={4000} value={draft.value.context} onChange={e => edit({ context: e.target.value })} /></label>
      <label>{ui("Study approach ")}<select value={draft.value.studyType} onChange={e => edit({ studyType: e.target.value as "empirical" | "literature" })}><option value="empirical">{ui("Empirical")}</option><option value="literature">{ui("Literature")}</option></select></label>
      {draft.value.pairs.map((pair, i) => <div key={i} className="flex gap-2"><label>{ui("Objective ")}{i + 1}<input maxLength={1000} value={pair.objective} onChange={e => edit({ pairs: draft.value.pairs.map((p, n) => n === i ? { ...p, objective: e.target.value } : p) })} /></label><label>{ui("Question ")}{i + 1}<input maxLength={1000} value={pair.question} onChange={e => edit({ pairs: draft.value.pairs.map((p, n) => n === i ? { ...p, question: e.target.value } : p) })} /></label></div>)}
      <button disabled={draft.value.pairs.length >= 10} onClick={() => edit({ pairs: [...draft.value.pairs, { objective: "", question: "" }] })}>{ui("Add objective and question")}</button>
      <label>{ui("Methodology")}<textarea maxLength={8000} value={draft.value.methodology} onChange={e => edit({ methodology: e.target.value })} /></label>
      {draft.value.chapterTitles.map((title, i) => <label className="block" key={i}>{ui("Chapter ")}{i + 1}<input maxLength={1000} value={title} onChange={e => edit({ chapterTitles: draft.value.chapterTitles.map((t, n) => n === i ? e.target.value : t) })} /></label>)}
      <label><input type="checkbox" checked={reviewed === reviewKey} onChange={e => setReviewed(e.target.checked ? reviewKey : undefined)} />{ui(" I reviewed the current plan content")}</label>
      <button disabled={confirmPlan.isPending || reviewed !== reviewKey || !project.draft || proposalValueKey(project.draft.value) !== proposalValueKey(draft.value)}
        onClick={() => confirmPlan.mutate()}>{ui("Confirm saved research plan")}</button>
    </fieldset>
    {confirmPlan.error && <p role="alert">{confirmPlan.error.message}</p>}
    {draft.value.suggestion && <details><summary>{ui("Saved suggestions")}</summary><pre className="whitespace-pre-wrap">{JSON.stringify(draft.value.suggestion.proposal, null, 2)}</pre></details>}
    <button disabled={disabled} onClick={draft.retrySave}>{ui("Retry save")}</button>
    <button disabled={disabled} onClick={async () => { if (await confirmAction("Load the server draft? Browser recovery copies will remain available.")) void draft.loadSaved(); }}>{ui("Load saved draft")}</button>
    <details><summary>{ui("Other browser recovery copies (")}{draft.recoveries.length})</summary>{draft.recoveries.map(copy => <div key={copy.key}><span>{copy.recovery.value.context || "Untitled recovery"}</span> <button disabled={disabled} onClick={async () => { if (await confirmAction("Open this recovery copy? Your current edits will be preserved.")) void draft.restoreRecovery(copy.key); }}>{ui("Open recovery")}</button></div>)}</details>
  </section>;
}
