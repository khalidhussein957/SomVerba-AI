"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Repeat,
  Replace,
  Search,
  Text,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { readFindState } from "./extensions/find-replace";

/**
 * Word-style Find & Replace overlay. Anchored to the top-right of
 * the editor so it doesn't cover the ribbon or the caret. Live
 * highlights matches via the `findReplace` extension's Decoration
 * plugin; "N of M" counter reflects the current focused match.
 *
 * Keyboard:
 *   Enter          — next match
 *   Shift+Enter    — previous match
 *   Escape         — close (clears highlights)
 */
export function FindReplaceDialog({
  editor,
  onClose,
}: {
  editor: Editor | null;
  onClose: () => void;
}) {
  const ui = useUiText();

  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // If the editor unmounts while the modal is open (e.g. the user
  // navigates away mid-search) the dialog would just silently no-op.
  // Auto-close so the UI reflects that Find isn't currently
  // operating on anything.
  useEffect(() => {
    if (editor === null) onClose();
  }, [editor, onClose]);

  // Sync the plugin state whenever the query or options change. This
  // stays inside a query-parameter effect (not a subscription) so we
  // treat the editor as an external system to write into — no
  // setState happens in the effect body.
  useEffect(() => {
    if (!editor) return;
    editor
      .chain()
      .setFindQuery(query, { caseSensitive, wholeWord })
      .run();
  }, [editor, query, caseSensitive, wholeWord]);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // `useEditorState` re-renders when transactions land, so the "N of
  // M" counter tracks selection + doc changes without a manual
  // event-listener plumbing.
  const findState = useEditorState({
    editor,
    selector: (ctx) => (ctx.editor ? readFindState(ctx.editor) : null),
  });
  const total = findState?.matches.length ?? 0;
  const activeIndex = findState?.activeIndex ?? -1;
  const positionLabel =
    total === 0
      ? query
        ? "No matches"
        : ""
      : `${activeIndex + 1} of ${total}`;

  const goto = (dir: "next" | "prev") => {
    if (!editor) return;
    if (dir === "next") editor.commands.selectNextMatch();
    else editor.commands.selectPrevMatch();
  };

  const replaceOne = () => {
    if (!editor) return;
    editor.chain().replaceCurrentMatch(replacement).focus().run();
  };

  const replaceAll = () => {
    if (!editor || !query) return;
    editor
      .chain()
      .replaceAllMatches(query, replacement, { caseSensitive, wholeWord })
      .focus()
      .run();
    setQuery("");
  };

  const close = () => {
    editor?.chain().clearFindQuery().focus().run();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-labelledby="find-replace-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      className={cn(
        "fixed right-6 top-24 z-40 w-[min(96vw,26rem)] rounded-xl border border-border",
        "bg-card/95 p-3 shadow-xl backdrop-blur",
      )}
    >
      <div className="flex items-center gap-2">
        <p id="find-replace-title" className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Find & replace")}</p>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowReplace((v) => !v)}
            className={cn(
              "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground",
              showReplace && "bg-muted text-foreground",
            )}
            title={showReplace ? ui("Hide replace field") : ui("Show replace field")}
            aria-label={ui("Toggle replace")}
          >
            <Replace className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={close}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label={ui("Close")}
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-1">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              goto(e.shiftKey ? "prev" : "next");
            }
          }}
          placeholder={ui("Find in document")}
          className="h-8"
        />
        <button
          type="button"
          onClick={() => setCaseSensitive((v) => !v)}
          title={ui("Match case")}
          aria-pressed={caseSensitive}
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground",
            caseSensitive && "bg-primary/10 text-primary",
          )}
        >
          <CaseSensitive className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setWholeWord((v) => !v)}
          title={ui("Whole word")}
          aria-pressed={wholeWord}
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground",
            wholeWord && "bg-primary/10 text-primary",
          )}
        >
          <Text className="size-3.5" />
        </button>
      </div>

      {showReplace && (
        <div className="mt-2 flex items-center gap-1">
          <Repeat className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceOne();
              }
            }}
            placeholder={ui("Replace with")}
            className="h-8"
          />
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        <span className="text-xs tabular-nums text-muted-foreground">
          {positionLabel}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => goto("prev")}
            disabled={total === 0}
            className="inline-flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40"
            aria-label={ui("Previous match")}
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => goto("next")}
            disabled={total === 0}
            className="inline-flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40"
            aria-label={ui("Next match")}
          >
            <ChevronDown className="size-3.5" />
          </button>
        </div>
      </div>

      {showReplace && (
        <div className="mt-2 flex justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={replaceOne}
            disabled={total === 0}
          >
            {ui("Replace")}</Button>
          <Button size="sm" onClick={replaceAll} disabled={total === 0}>
            {ui("Replace all")}</Button>
        </div>
      )}
    </div>
  );
}
