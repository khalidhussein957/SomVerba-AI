"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Standalone `<input>` that supports `@mention` autocomplete against
 * workspace members. Distinct from the editor's Mention extension —
 * this one lives outside the ProseMirror DOM (comment reply / new-
 * comment fields) so it can't reuse the editor picker.
 *
 * Stored value uses the `@[Name](userId)` token format so the raw
 * string round-trips through plain-string storage. `renderCommentBody`
 * (in this file) turns those tokens into pill spans for display.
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
  workspaceId: Id<"workspaces"> | null;
  placeholder?: string;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pickerState, setPickerState] = useState<{
    query: string;
    from: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const members = useQuery(
    api.workspaces.listMembers,
    workspaceId ? { workspaceId } : "skip",
  );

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
    // Replace from the `@` all the way to the current cursor with
    // the `@[Name](userId)` token plus a trailing space.
    const cursor = inputRef.current?.selectionStart ?? value.length;
    const from = pickerState.from;
    const token = `@[${name}](${String(m.userId)}) `;
    const next = value.slice(0, from) + token + value.slice(cursor);
    onChange(next);
    closePicker();
    // Re-focus + place cursor after the token.
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const pos = from + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  // Detect the trigger position + query text based on the current
  // value + caret. Runs from `onSelectionChange` / `onInput` so both
  // typing and cursor jumps update the picker.
  const refreshTrigger = () => {
    const el = inputRef.current;
    if (!el) return;
    const cursor = el.selectionStart ?? 0;
    const before = value.slice(0, cursor);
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
    setPickerState({ query, from: atIdx });
    setActiveIndex(0);
  };

  // Refresh on every value change (typing) — cheap since it only
  // reads the local state.
  useEffect(() => {
    refreshTrigger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className={cn("relative", className)}>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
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
        onClick={refreshTrigger}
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
            Mention
          </p>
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
 * pill spans. Returns a React fragment array; callers wrap it in
 * their own container (paragraph, list item, etc.).
 */
export function renderCommentBody(body: string): React.ReactNode {
  const rx = /@\[([^\]]+)\]\(([^)]+)\)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = rx.exec(body)) !== null) {
    if (m.index > last) {
      parts.push(body.slice(last, m.index));
    }
    parts.push(
      <span
        key={`m-${key++}`}
        className="mx-0.5 inline-block rounded-full bg-primary/10 px-1.5 py-0 text-primary"
        title={m[2]}
      >
        @{m[1]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
}
