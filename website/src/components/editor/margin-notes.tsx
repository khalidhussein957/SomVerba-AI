"use client";

import { type RefObject, useLayoutEffect, useState } from "react";
import { cn } from "@/lib/utils";

const LABEL_WIDTH = 150;
// Narrow margins (e.g. tool panel open) get a dot instead of a label.
const DOT_WIDTH = 10;
const GAP = 16;

type Note = {
  top: number;
  height: number;
  right: number; // px from the container's left edge to the label's right
  count: number;
  unsupported: number;
};

/**
 * Grammarly-style margin notes: a label and a line beside each
 * paragraph that holds a claim ("Unsupported claim" wins over
 * "Supported claim"). Positions come from the rendered claim marks, so
 * they're recomputed whenever the doc or the container size changes.
 * A narrow margin gets a coloured dot (label on hover); no margin at
 * all hides them.
 */
export function MarginNotes({
  container,
  claims,
  doc,
  onOpen,
}: {
  container: RefObject<HTMLDivElement | null>;
  claims: { _id: string; supported: boolean }[];
  /** The editor doc; a new value means the text (and layout) changed. */
  doc: unknown;
  onOpen: () => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const byBlock = new Map<Element, Note>();
      for (const c of claims) {
        const block = root
          .querySelector(`[data-claim-id="${CSS.escape(c._id)}"]`)
          ?.closest("p, h1, h2, h3, h4, h5, h6, li");
        if (!block) continue;
        const r = block.getBoundingClientRect();
        const note = byBlock.get(block) ?? {
          top: r.top - box.top,
          height: r.height,
          right: r.left - box.left - GAP,
          count: 0,
          unsupported: 0,
        };
        note.count++;
        if (!c.supported) note.unsupported++;
        byBlock.set(block, note);
      }
      setNotes([...byBlock.values()].filter((n) => n.right >= DOT_WIDTH));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [container, claims, doc]);

  return notes.map((n) => {
    const bad = n.unsupported > 0;
    const count = bad ? n.unsupported : n.count;
    const raw = `${count > 1 ? `${count} ` : ""}${bad ? "unsupported" : "supported"} claim${count > 1 ? "s" : ""}`;
    const label = raw[0].toUpperCase() + raw.slice(1);
    const compact = n.right < LABEL_WIDTH;
    const width = compact ? DOT_WIDTH : LABEL_WIDTH;
    return (
      <button
        key={`${n.top}-${n.right}`}
        type="button"
        onClick={onOpen}
        title={compact ? label : undefined}
        aria-label={label}
        style={{ top: n.top, height: n.height, left: n.right - width, width }}
        className={cn(
          "absolute flex justify-end border-e-2 text-right text-xs font-medium leading-5",
          compact ? "pe-0.5 pt-1.5" : "pe-2",
          bad
            ? "border-amber-500 text-amber-700 dark:text-amber-400"
            : "border-primary text-primary",
        )}
      >
        {compact ? (
          <span
            className={cn("size-2 rounded-full", bad ? "bg-amber-500" : "bg-primary")}
          />
        ) : (
          label
        )}
      </button>
    );
  });
}
