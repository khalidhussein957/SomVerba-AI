"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {request} from "@/lib/postgres/client";
import {usePostgresSession} from "@/lib/postgres/session";

import {
  MENTION_TOKEN_RX,
  buildMentionToken,
  decodeMentionName,
} from "../../../../../shared/mention-refs";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Standalone `<input>` that supports `@mention` autocomplete against
 * workspace members. Distinct from the editor's Mention extension —
 * this one lives outside the ProseMirror DOM (comment reply / new-
 * comment fields) so it can't reuse the editor picker.
 *
 * Stored value uses the `@[Name](userId)` token format so the raw
 * string round-trips through plain-string storage. The shared
 * `shared/mention-refs.ts` module owns the encoding (escapes `]` in
 * names) so `renderCommentBody` and the server-side parser stay in
 * sync with the picker.
 */
export function MentionInput({
  value,
  onChange,
  onSubmit,
  workspaceId,
  placeholder,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
  workspaceId: string | null;
  placeholder?: string;
  className?: string;
}) {
  const ui = useUiText();

  const inputRef = useRef<HTMLInputElement>(null);
  const [pickerState, setPickerState] = useState<{
    query: string;
    from: number;
    /** Cursor position captured from the input event that produced
     *  the query — read from `event.target.selectionStart` so we
     *  don't race a stale ref lookup after React commits. */
    caret: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // `blurTimerRef` gives click-on-suggestion a chance to commit
  // before we hide the picker via the input's onBlur.
  const blurTimerRef = useRef<number | null>(null);

  const session=usePostgresSession();
  const members = useQuery({queryKey:['postgres',session.data?.user.id,'workspace-people',workspaceId],enabled:!!workspaceId&&!!session.data?.user.emailVerified,
    queryFn:async()=> (await request<{id:string;name:string;email:string}[]>(`workspaces/${workspaceId}/members`)).map(member=>({...member,userId:member.id,_id:member.id})),refetchInterval:5000}).data;
  const filtered = useMemo(() => {
    if (!members || !pickerState) return [];
    const q = pickerState.query.toLowerCase();
    return members
      .filter((m) => {
        const name = (m.name ?? m.email ?? "").toLowerCase();
        return q.length === 0 ? true : name.includes(q);
      })
      .slice(0, 6);
  }, [members, pickerState]);

  const closePicker = () => {
    setPickerState(null);
    setActiveIndex(0);
  };

  const commitPick = (m: NonNullable<typeof members>[number]) => {
    if (!pickerState) return;
    const name = m.name ?? m.email ?? "Member";
    // Use the caret captured with the trigger event so a stale ref
    // read can't slice the wrong range. `buildMentionToken` escapes
    // `]` in the name so the regex stays intact for names like
    // `Foo] Bar` (a workspace admin can set anything).
    const token = `${buildMentionToken(name, String(m.userId))} `;
    const from = pickerState.from;
    const to = pickerState.caret;
    const next = value.slice(0, from) + token + value.slice(to);
    onChange(next);
    closePicker();
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const pos = from + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  /**
   * Decide from the CURRENT text + caret whether the picker should
   * be visible + what query to show. Split into a pure function so
   * `onChange` (which sees the fresh caret via `event.target`) and
   * `onClick` (which re-uses the input ref) can both feed it.
   */
  const evaluateTrigger = (nextValue: string, caret: number) => {
    const before = nextValue.slice(0, caret);
    const atIdx = before.lastIndexOf("@");
    if (atIdx < 0) {
      closePicker();
      return;
    }
    const preceded = before[atIdx - 1] ?? "";
    const trigger = atIdx === 0 || !/\w/.test(preceded);
    if (!trigger) {
      closePicker();
      return;
    }
    const query = before.slice(atIdx + 1);
    if (/\s/.test(query) || query.length > 32) {
      closePicker();
      return;
    }
    setPickerState({ query, from: atIdx, caret });
    setActiveIndex(0);
  };

  // Recheck the trigger whenever `value` changes via routes other
  // than `onChange` (e.g. programmatic setState by the parent). The
  // primary keystroke path calls `evaluateTrigger` directly with the
  // fresh caret so we don't rely on this effect for correctness.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    evaluateTrigger(value, el.selectionStart ?? value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className={cn("relative", className)}>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          // Read caret directly from the event target — it's the
          // authoritative post-edit position, no ref race.
          evaluateTrigger(next, e.target.selectionStart ?? next.length);
        }}
        onKeyDown={(e) => {
          if (pickerState && filtered.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((i) => (i + 1) % filtered.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex(
                (i) => (i - 1 + filtered.length) % filtered.length,
              );
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              commitPick(filtered[activeIndex] ?? filtered[0]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              closePicker();
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey && onSubmit) {
            e.preventDefault();
            onSubmit();
          }
        }}
        onClick={(e) => {
          const target = e.currentTarget;
          evaluateTrigger(value, target.selectionStart ?? value.length);
        }}
        onBlur={() => {
          // Give a click-on-suggestion time to commit; if nothing
          // else steals focus in the next tick, close the picker.
          if (blurTimerRef.current !== null) {
            window.clearTimeout(blurTimerRef.current);
          }
          blurTimerRef.current = window.setTimeout(() => {
            closePicker();
            blurTimerRef.current = null;
          }, 100);
        }}
        onFocus={() => {
          if (blurTimerRef.current !== null) {
            window.clearTimeout(blurTimerRef.current);
            blurTimerRef.current = null;
          }
        }}
        placeholder={placeholder}
        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-primary"
      />
      {pickerState && filtered.length > 0 && (
        <div
          role="listbox"
          className={cn(
            "absolute left-0 top-full z-30 mt-1 min-w-[220px] max-w-xs rounded-lg border border-border bg-card/95 p-1 shadow-xl backdrop-blur",
          )}
          onMouseDown={(e) => e.preventDefault()}
        >
          <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Mention")}</p>
          <ul className="grid gap-0.5">
            {filtered.map((m, i) => (
              <li key={String(m._id)}>
                <button
                  type="button"
                  onClick={() => commitPick(m)}
                  onMouseEnter={() => setActiveIndex(i)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition",
                    i === activeIndex
                      ? "bg-primary/10 text-primary"
                      : "hover:bg-muted",
                  )}
                >
                  <span className="grid size-5 place-items-center rounded-full bg-primary/15 text-[9px] font-semibold uppercase text-primary">
                    {(m.name ?? m.email ?? "?").slice(0, 2)}
                  </span>
                  <span className="grid gap-0">
                    <span className="text-xs">{m.name ?? m.email}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Render a stored comment body with `@[Name](userId)` tokens as
 * pill spans. Uses the shared regex + name-decoder from
 * `shared/mention-refs.ts` so it stays consistent with the server-
 * side parser + the picker's encoder.
 */
export function renderCommentBody(body: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  const rx = new RegExp(MENTION_TOKEN_RX.source, "g");
  while ((m = rx.exec(body)) !== null) {
    if (m.index > last) {
      parts.push(body.slice(last, m.index));
    }
    const name = decodeMentionName(m[1] ?? "");
    parts.push(
      <span
        key={`m-${key++}`}
        className="mx-0.5 inline-block rounded-full bg-primary/10 px-1.5 py-0 text-primary"
        title={m[2]}
      >
        @{name}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
}
