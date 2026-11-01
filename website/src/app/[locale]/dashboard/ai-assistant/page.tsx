"use client";


import {personalizedPrompts, type Personalization} from "@somverba/shared/personalization";
import {useUiText} from "@/i18n/use-ui-text";
import {
  useConversations,
  useMessages,
  useCreateConversation,
  useDeleteConversation,
} from "@/lib/postgres/ai-hooks";
import {
  Bot,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
  User,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useStreamingChat } from "@/lib/use-streaming-chat";
import { cn, errorMessage } from "@/lib/utils";
import {Link as Link} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { useAccountQuery } from "@/lib/postgres/account-client";
import { readLandingDraft, clearLandingDraft } from "@/lib/landing-draft";

/**
 * AI Assistant surface. Two-pane layout: left rail of conversations,
 * right pane of the active thread. New conversations are created
 * lazily when the user sends their first message so we don't leave
 * empty rows on cancel.
 */
export default function AiAssistantPage() {
  const ui = useUiText();

  const account = useAccountQuery<{ planKey: string }>();
  if (!account.data) return <p role="status">{ui("Loading your AI workspace…")}</p>;
  if (account.data.planKey === "free")
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-8 sm:p-12">
        <h1 className="text-3xl font-semibold tracking-tight">
          {ui("Your idea is ready for its next step.")}</h1>
        <p className="mt-5 leading-7 text-muted-foreground">
          {ui("Choose a paid plan to continue with AI. The draft you brought from the landing page stays saved in this browser tab.")}</p>
        <Link
          href="/dashboard/subscription"
          className="mt-7 inline-flex min-h-12 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
        >
          {ui("Choose your plan")}</Link>
      </div>
    );
  return <AssistantWorkspace />;
}

function AssistantWorkspace() {
  const ui = useUiText();

  const {
    results,
    status: listStatus,
    error: listError,
    loadMore,
  } = useConversations();
  const conversations = listStatus === "LoadingFirstPage" ? undefined : results;
  const create = useCreateConversation();
  const del = useDeleteConversation();
  const requested=useSearchParams().get("conversation");
  const [selection,setSelection]=useState<{url:string|null;id:string|null}>({url:requested,id:requested});
  const activeId=selection.url===requested?selection.id:requested;
  const setActiveId=(id:string|null)=>setSelection({url:requested,id});
  const [initialDraft, setInitialDraft] = useState("");
  const streamingChat = useStreamingChat(activeId);
  const pending = streamingChat.status.kind === "streaming";

  const onNew = async (prompt?: string) => {
    try {
      const id = await create({});
      setInitialDraft(prompt ?? readLandingDraft());
      setActiveId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    }
  };

  const onDelete = async (id: string) => {
    if (!window.confirm("Delete this conversation?")) return;
    try {
      await del({ conversationId: id });
      if (activeId === id) setActiveId(null);
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    }
  };

  return (
    <div className="flex h-[calc(100svh-6rem)] flex-col gap-6">
      {listError && <p role="alert">{listError.message}</p>}
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("AI Assistant")}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {ui("Chat with SomVerba")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("Brainstorm outlines, ask about your writing, or work through arguments. Each conversation keeps its context — pick up where you left off.")}</p>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[16rem_1fr]">
        <aside className="flex min-h-0 flex-col rounded-2xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border p-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {ui("Conversations")}</p>
            <Button size="sm" onClick={() => void onNew()}>
              <MessageSquarePlus className="size-3.5" />{ui(" New")}</Button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {conversations === undefined && (
              <li className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />{ui(" Loading…")}</li>
            )}
            {conversations && conversations.length === 0 && (
              <li className="p-4 text-xs text-muted-foreground">
                {ui("No conversations yet. Start one to say hi.")}</li>
            )}
            {conversations?.map((c) => (
              <li key={c._id}>
                <div
                  className={cn(
                    "group flex items-center gap-2 border-b border-border/40 px-3 py-2 text-left transition hover:bg-muted",
                    activeId === c._id && "bg-muted",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setActiveId(c._id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-medium text-foreground">
                      {c.title || "New chat"}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {relativeTime(c.updatedAt)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(c._id)}
                    aria-label={ui("Delete conversation")}
                    className="opacity-0 transition hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
            {(listStatus === "CanLoadMore" || listStatus === "LoadingMore") && (
              <li className="p-2 text-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => loadMore(30)}
                  disabled={listStatus === "LoadingMore"}
                >
                  {ui("Load more")}</Button>
              </li>
            )}
          </ul>
        </aside>

        <section className="flex min-h-0 flex-col rounded-2xl border border-border bg-card">
          {activeId === null ? (
            <EmptyState onNew={prompt => void onNew(prompt)} />
          ) : (
            <ChatPane
              key={activeId}
              conversationId={activeId}
              initialDraft={initialDraft}
              onSend={async (userMessage) => {
                const result = await streamingChat.run({
                  conversationId: activeId,
                  userMessage,
                });
                if (result.kind === "done") {
                  clearLandingDraft();
                  return true;
                }
                if (result.kind !== "error") return false;
                toast.error(result.message);
                if (result.sent) clearLandingDraft();
                return result.sent === true;
              }}
              pending={pending}
              streamingRequestId={streamingChat.requestId}
              activity={
                (streamingChat.tool && TOOL_ACTIVITY[streamingChat.tool]) ||
                "Thinking"
              }
              streamingPartial={
                streamingChat.status.kind === "streaming"
                  ? streamingChat.partial
                  : null
              }
            />
          )}
        </section>
      </div>
    </div>
  );
}

// Shown while the assistant looks something up (see server/postgres/ai-tools.ts).
const TOOL_ACTIVITY: Record<string, string> = {
  search_documents: "Searching your documents",
  search_sources: "Searching your sources",
  list_claims: "Checking your claims",
};

function EmptyState({ onNew }: { onNew: (prompt?: string) => void }) {
  const ui = useUiText();
  const preferences = useAccountQuery<Personalization|null>("writing", {throwOnError:false}).data;

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
        <Bot className="size-5" />
      </div>
      <p className="font-semibold">{ui("Start with your idea")}</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        {ui("Start a conversation to pick up your saved draft, or choose an existing thread to continue your research.")}</p>
      <div className="grid w-full max-w-md gap-2">{personalizedPrompts(preferences).map(prompt=><button key={prompt} type="button" onClick={()=>onNew(ui(prompt))} className="min-h-11 rounded-lg border border-border px-4 py-3 text-left text-sm hover:bg-muted">{ui(prompt)}</button>)}</div>
      <Button onClick={() => onNew()}>
        <MessageSquarePlus className="size-4" />{ui(" New conversation")}</Button>
    </div>
  );
}

function ChatPane({
  conversationId,
  initialDraft,
  onSend,
  pending,
  streamingPartial,
  streamingRequestId,
  activity,
}: {
  conversationId: string;
  initialDraft: string;
  /** Resolves false when the server never took the message (caller toasted). */
  onSend: (userMessage: string) => Promise<boolean>;
  pending: boolean;
  streamingPartial: string | null;
  streamingRequestId?: string;
  activity: string;
}) {
  const ui = useUiText();

  // Newest first from the server; reversed so the thread reads top-down.
  const { results, status, loadMore, error } = useMessages(conversationId);
  const messages =
    status === "LoadingFirstPage" ? undefined : results.toReversed();
  const newestId = results[0]?._id;
  const [draft, setDraft] = useState(initialDraft);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Follow new turns, but not when older ones are loaded above.
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [newestId]);

  const submit = async () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || pending) return;
    const text = draft;
    setDraft("");
    // Give the text back if it never reached the server, unless the
    // user has typed something new since.
    if (!(await onSend(trimmed))) setDraft((d) => d || text);
  };

  return (
    <>
      {error && <p role="alert">{error.message}</p>}
      <div
        ref={scrollRef}
        data-streaming-request-id={streamingRequestId}
        className="min-h-0 flex-1 overflow-y-auto p-5"
      >
        {messages === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />{ui(" Loading…")}</div>
        ) : messages.length === 0 ? (
          <div className="grid h-full place-items-center text-center text-sm text-muted-foreground">
            <p>{ui("Say something to get started.")}</p>
          </div>
        ) : (
          <ul className="grid gap-4">
            {(status === "CanLoadMore" || status === "LoadingMore") && (
              <li className="text-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => loadMore(50)}
                  disabled={status === "LoadingMore"}
                >
                  {ui("Load earlier messages")}</Button>
              </li>
            )}
            {messages.map((m) => (
              <li key={m._id} className="flex gap-3">
                <div
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full",
                    m.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "bg-accent text-accent-foreground",
                  )}
                >
                  {m.role === "user" ? (
                    <User className="size-4" />
                  ) : (
                    <Bot className="size-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {m.role === "user" ? ui("You") : ui("Assistant")}
                    {m.model && (
                      <span className="ms-2 font-mono normal-case tracking-normal text-[10px] opacity-60">
                        {m.model}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                    {m.content}
                  </p>
                </div>
              </li>
            ))}
            {pending &&
              !messages.some(
                (m) =>
                  m.role === "assistant" &&
                  m.requestId !== undefined &&
                  m.requestId === streamingRequestId,
              ) && (
                <li className="flex gap-3">
                  <div className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                    <Bot className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      {ui("Assistant")}<span className="ms-2 inline-flex items-center gap-1 normal-case tracking-normal">
                        <Loader2 className="size-3 animate-spin" />
                        {streamingPartial && streamingPartial.length > 0
                          ? ui("Streaming")
                          : activity}
                      </span>
                    </p>
                    {streamingPartial && streamingPartial.length > 0 && (
                      <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                        {streamingPartial}
                      </p>
                    )}
                  </div>
                </li>
              )}
          </ul>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="border-t border-border p-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder={ui("Ask me anything about your writing…")}
            rows={2}
            className="min-h-[42px] flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
            disabled={pending}
          />
          <Button type="submit" disabled={pending || draft.trim().length === 0}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
            {ui("Send")}</Button>
        </div>
      </form>
    </>
  );
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}
