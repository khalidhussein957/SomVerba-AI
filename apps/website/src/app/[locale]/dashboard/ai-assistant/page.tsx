"use client";
import {confirmAction} from "@/lib/app-dialogs";

import {personalizedPrompts, type Personalization} from "@somverba/shared/personalization";
import {useUiText} from "@/i18n/use-ui-text";
import {useLocale} from "next-intl";
import {useConversations, useMessages, useCreateConversation, useDeleteConversation} from "@/lib/postgres/ai-hooks";
import {History, Loader2, Plus, Send, Trash2, Copy, ArrowUpRight} from "lucide-react";
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription} from "@/components/ui/sheet";
import {readChatDrafts, saveChatDrafts} from "@/lib/chat-drafts";
import {usePostgresSession} from "@/lib/postgres/session";
import {useStreamingChat, type ChatStreamStatus} from "@/lib/use-streaming-chat";
import {errorMessage} from "@/lib/utils";
import {Link} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import {useAccountQuery} from "@/lib/postgres/account-client";
import {readLandingDraft, clearLandingDraft} from "@/lib/landing-draft";
import {FormattedAnswer} from "@/components/dashboard/formatted-answer";
import styles from "@/components/dashboard/workspace.module.css";

export default function AiAssistantPage() {
  const ui = useUiText();
  const userId = usePostgresSession().data?.user.id;
  const account = useAccountQuery<{planKey: string}>("", {throwOnError: false});
  if (account.isError) return <div role="alert" className="m-6 space-y-4"><p>{ui("Could not load your AI workspace. Please try again.")}</p><Button onClick={() => void account.refetch()}>{ui("Try again")}</Button></div>;
  if (!account.data || !userId) return <p role="status" className="p-8">{ui("Loading your AI workspace…")}</p>;
  if (account.data.planKey === "free") return <div className="m-6 mx-auto max-w-2xl rounded-2xl border bg-card p-8 sm:p-12">
    <h1 className="text-3xl font-semibold">{ui("Your idea is ready for its next step.")}</h1>
    <p className="mt-5 leading-7 text-muted-foreground">{ui("Choose a paid plan to continue with AI. The draft you brought from the landing page stays saved in this browser tab.")}</p>
    <Link href="/dashboard/subscription" className="mt-7 inline-flex min-h-12 items-center rounded-xl bg-[#24634b] px-5 font-semibold text-white">{ui("Choose your plan")}</Link>
  </div>;
  return <AssistantWorkspace key={userId} userId={userId}/>;
}

const TOOL_ACTIVITY: Record<string, string> = {search_documents: "Searching your documents", search_sources: "Searching your sources", list_claims: "Checking your claims"};

function AssistantWorkspace({userId}: {userId: string}) {
  const ui = useUiText(), locale = useLocale();
  const preferences = useAccountQuery<Personalization | null>("writing", {throwOnError: false}).data;
  const {results, status: listStatus, error: listError, loadMore} = useConversations();
  const create = useCreateConversation(), del = useDeleteConversation();
  const activeId = useSearchParams().get("conversation");
  const [history, setHistory] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [deleting, setDeleting] = useState<string[]>([]);
  const draftsRef = useRef<Record<string, string>>({});
  const deleteLocks = useRef(new Set<string>());
  const updateDrafts = useCallback((update: (old: Record<string, string>) => Record<string, string>) => {
    const next = update(draftsRef.current);
    draftsRef.current = next;
    setDrafts(next);
    setSaveError(!saveChatDrafts(userId, next));
  }, [userId]);
  const locks = useRef(new Set<string>());
  const composer = useRef<HTMLTextAreaElement>(null);
  const streaming = useStreamingChat(activeId);
  const pending = creating || streaming.status.kind === "streaming";
  const draftKey = activeId ?? "new";
  const draft = drafts[draftKey] ?? "";
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const saved = readChatDrafts(userId), landing = readLandingDraft();
      if (landing && !saved.new) saved.new = landing;
      updateDrafts(() => saved);
      setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [userId, updateDrafts]);
  const select = (id: string | null, replace = false) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("conversation", id);
    else url.searchParams.delete("conversation");
    if (url.href !== window.location.href) window.history[replace ? "replaceState" : "pushState"](null, "", url);
    setHistory(false);
  };
  const newChat = () => {select(null); requestAnimationFrame(() => composer.current?.focus());};
  const submit = async () => {
    const text = draft.trim(), key = draftKey;
    if (!ready || !text || pending || locks.current.has(key) || deleteLocks.current.has(key)) return;
    locks.current.add(key);
    let id = activeId;
    updateDrafts(old => ({...old, [key]: ""}));
    try {
      if (!id) {
        setCreating(true);
        try {id = await create({});} finally {setCreating(false);}
        locks.current.add(id);
        // Move text typed while creation was in flight into the created conversation.
        updateDrafts(old => ({...old, [id!]: old.new ?? "", new: ""}));
        select(id, true);
      }
      const result = await streaming.run({conversationId: id, userMessage: text});
      const accepted = result.kind === "done" || (result.kind === "error" && result.sent === true);
      if (accepted && readLandingDraft().trim() === text) clearLandingDraft();
      if (!accepted) updateDrafts(old => ({...old, [id ?? key]: old[id ?? key] ? `${text}\n\n${old[id ?? key]}` : text}));
      if (result.kind === "error") toast.error(result.message);
    } catch (error) {
      updateDrafts(old => ({...old, [id ?? key]: old[id ?? key] ? `${text}\n\n${old[id ?? key]}` : text}));
      toast.error(errorMessage(error, ui("Could not send. Please try again.")));
    } finally {locks.current.delete(key); if (id) locks.current.delete(id);}
  };
  const remove = async (id: string) => {
    if (creating || streaming.isStreaming(id) || deleteLocks.current.has(id)) return;
    deleteLocks.current.add(id); setDeleting(old => [...old, id]);
    try {
      if (!await confirmAction(ui("Delete this conversation?")) || streaming.isStreaming(id)) return;
      await del({conversationId: id}); updateDrafts(old => {const next = {...old}; delete next[id]; return next;}); if (new URL(window.location.href).searchParams.get("conversation") === id) select(null, true);}
    catch (error) {toast.error(errorMessage(error, ui("Could not delete conversation.")));}
    finally {deleteLocks.current.delete(id); setDeleting(old => old.filter(item => item !== id));}
  };
  return <div className={styles.chat}>
    <Sheet open={history} onOpenChange={setHistory}>
    <header className={styles.chatHeader}>
      <h1>{ui("AI Chat")}</h1>
      <div><SheetTrigger asChild><Button variant="ghost" aria-label={ui("Chat history")}><History className="size-4"/><span className={styles.historyLabel}>{ui("Chat history")}</span></Button></SheetTrigger>
        <Button variant="outline" aria-label={ui("New conversation")} onClick={newChat} disabled={creating}><Plus className="size-4"/><span>{ui("New conversation")}</span></Button></div>
    </header>
      <SheetContent className={styles.history}>
        <SheetHeader><SheetTitle>{ui("Chat history")}</SheetTitle><SheetDescription>{ui("Pick up an earlier conversation.")}</SheetDescription></SheetHeader>
        {listError && <p role="alert" className="px-4">{listError.message}</p>}
        <ul className={styles.historyList}>
          {listStatus === "LoadingFirstPage" && <li role="status">{ui("Loading…")}</li>}
          {listStatus !== "LoadingFirstPage" && !listError && !results.length && <li>{ui("No conversations yet. Your first message starts one.")}</li>}
          {results.map(c => <li key={c._id} data-active={activeId === c._id}>
            <button disabled={deleting.includes(c._id)} aria-pressed={activeId === c._id} title={c.title} onClick={() => select(c._id)}><strong id={`chat-title-${c._id}`}>{c.title || ui("New chat")}</strong><time>{new Intl.DateTimeFormat(locale, {month: "short", day: "numeric", year: "numeric"}).format(c.updatedAt)}</time></button>
            <Button variant="ghost" aria-label={ui("Delete conversation")} aria-describedby={`chat-title-${c._id}`} disabled={creating || streaming.isStreaming(c._id) || deleting.includes(c._id)} onClick={() => void remove(c._id)}><Trash2 className="size-4"/></Button>
          </li>)}
          {(listStatus === "CanLoadMore" || listStatus === "LoadingMore") && <li><Button variant="ghost" onClick={() => loadMore(30)} disabled={listStatus === "LoadingMore"}>{ui("Load more")}</Button></li>}
        </ul>
      </SheetContent>
    {activeId ? <Thread key={activeId} id={activeId} pending={pending} streamStatus={streaming.status} partial={streaming.partial} requestId={streaming.requestId} activity={ui(TOOL_ACTIVITY[streaming.tool ?? ""] ?? "Thinking")}/> :
      <section className={styles.start}><div><h2>{ui("What would you like to work on?")}</h2><p>{ui("Bring a question, a paragraph, or the beginning of an idea.")}</p>
        <div className={styles.prompts}>{personalizedPrompts(preferences).map(prompt => <button key={prompt} disabled={!ready || creating} onClick={() => {updateDrafts(old => ({...old, new: ui(prompt)})); composer.current?.focus();}}>{ui(prompt)}<ArrowUpRight className="size-4"/></button>)}</div>
      </div></section>}
    <div className={styles.composerArea}>
      <form className={styles.composer} onSubmit={event => {event.preventDefault(); void submit();}}>
        <label className="sr-only" htmlFor="chat-message">{ui("Your message")}</label>
        <textarea ref={composer} id="chat-message" disabled={!ready || deleting.includes(draftKey)} maxLength={200000} value={draft} rows={3} onChange={event => updateDrafts(old => ({...old, [draftKey]: event.target.value}))}
          onKeyDown={event => {if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {event.preventDefault(); void submit();}}}
          placeholder={ui("Ask me anything about your writing…")}/>
        <div><Link href="/dashboard/library">{ui("Open library")} <ArrowUpRight className="size-3.5"/></Link>
          <Button type="submit" disabled={!ready || pending || deleting.includes(draftKey) || !draft.trim()}>{pending ? <Loader2 className="size-4 animate-spin"/> : <Send className="size-4"/>}{ui("Send")}</Button></div>
      </form>
      {saveError && <p role="status" className={styles.draftWarning}>{ui("Draft could not be saved in this tab. Copy it before leaving.")}</p>}
      <p className={styles.composerNote}>{ui("AI can make mistakes. Check important details and sources.")}</p>
    </div>
    </Sheet>
  </div>;
}

function Thread({id, pending, partial, requestId, activity, streamStatus}: {id: string; pending: boolean; streamStatus: ChatStreamStatus; partial: string; requestId?: string; activity: string}) {
  const ui = useUiText();
  const {results, status, loadMore, error, refetch} = useMessages(id);
  const scroll = useRef<HTMLDivElement>(null), following = useRef(true);
  const newestId = results[0]?._id;
  const olderPosition = useRef<{height: number; top: number} | null>(null);
  useLayoutEffect(() => {
    const node = scroll.current, position = olderPosition.current;
    if (node && position && status !== "LoadingMore") {node.scrollTop = position.top + node.scrollHeight - position.height; olderPosition.current = null;}
  }, [results.length, status]);
  const loadEarlier = () => {
    if (scroll.current) olderPosition.current = {height: scroll.current.scrollHeight, top: scroll.current.scrollTop};
    loadMore(50);
  };
  const persisted = results.some(message => message.role === "assistant" && !!requestId && message.requestId === requestId);
  useEffect(() => {if (following.current) scroll.current?.scrollTo({top: scroll.current.scrollHeight});}, [newestId, partial]);
  const copy = async (content: string) => {
    try {await navigator.clipboard.writeText(content); toast.success(ui("Answer copied"));}
    catch {toast.error(ui("Could not copy. Select the text to copy it."));}
  };
  return <section ref={scroll} className={styles.thread} onScroll={event => {const el = event.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;}}>
    <div className={styles.messages} data-streaming-request-id={requestId}>
      {error && <div role="alert"><p>{error.message}</p><Button variant="outline" onClick={() => void refetch()}>{ui("Try again")}</Button></div>}
      {status === "LoadingFirstPage" && <p role="status">{ui("Loading…")}</p>}
      {(status === "CanLoadMore" || status === "LoadingMore") && <Button variant="ghost" disabled={status === "LoadingMore"} onClick={loadEarlier}>{ui("Load earlier messages")}</Button>}
      {status !== "LoadingFirstPage" && !results.length && !error && !pending && !partial && <p>{ui("Say something to get started.")}</p>}
      {results.toReversed().map(message => <article key={message._id} className={message.role === "user" ? styles.userMessage : styles.answer}>
        <p className={styles.speaker}>{message.role === "user" ? ui("You") : "SomVerba"}</p>
        {message.role === "user" ? <p className={styles.userText}>{message.content}</p> : <><FormattedAnswer content={message.content}/><Button variant="ghost" className={styles.copy} onClick={() => void copy(message.content)}><Copy className="size-3.5"/>{ui("Copy answer")}</Button></>}
      </article>)}
      {!persisted && (pending || !!partial) && <article className={styles.answer}>
        <p className={styles.speaker}>SomVerba {pending && <span role="status"><Loader2 className="size-3 animate-spin"/>{partial ? ui("Streaming") : activity}</span>}</p>
        {partial && <FormattedAnswer content={partial}/>}
        {!pending && partial && <Button variant="ghost" className={styles.copy} onClick={() => void copy(partial)}><Copy className="size-3.5"/>{ui("Copy answer")}</Button>}
      </article>}
      {streamStatus.kind === "error" && <div role="alert" className={styles.streamError}><p>{streamStatus.message}</p>{streamStatus.sent && <p>{ui("The reply was interrupted. Your message was saved. Ask a follow-up to continue.")}</p>}</div>}
    </div>
  </section>;
}
