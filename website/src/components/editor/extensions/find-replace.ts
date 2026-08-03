import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Find & replace with in-editor decoration highlighting. Uses a
 * ProseMirror plugin so match rendering doesn't touch the document
 * (edit state stays clean) and undo doesn't stack search state.
 *
 * Commands:
 *   editor.commands.setFindQuery(query, opts?)      — highlight all matches
 *   editor.commands.clearFindQuery()                — remove highlights
 *   editor.commands.selectNextMatch()               — jump to next match
 *   editor.commands.selectPrevMatch()               — jump to previous match
 *   editor.commands.replaceCurrentMatch(with)       — replace the focused match
 *   editor.commands.replaceAllMatches(query, with)  — replace every match
 *
 * `readFindState(editor)` is the read-side hook the modal uses to
 * render the "3 of 12" indicator.
 *
 * Position accounting: we walk `doc.descendants` and run the regex on
 * each text node's own string, so match positions map straight back
 * to `pos + m.index` — no block-separator offset arithmetic. This is
 * also what makes matches never span block boundaries (correct
 * behaviour for a find affordance).
 */

export const findReplacePluginKey = new PluginKey("findReplace");

export type FindOptions = {
  caseSensitive?: boolean;
  wholeWord?: boolean;
};

type MatchRange = { from: number; to: number };

type FindState = {
  query: string;
  options: FindOptions;
  matches: MatchRange[];
  activeIndex: number; // -1 when no matches
  decorations: DecorationSet;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    findReplace: {
      setFindQuery: (query: string, opts?: FindOptions) => ReturnType;
      clearFindQuery: () => ReturnType;
      selectNextMatch: () => ReturnType;
      selectPrevMatch: () => ReturnType;
      replaceCurrentMatch: (replacement: string) => ReturnType;
      replaceAllMatches: (
        query: string,
        replacement: string,
        opts?: FindOptions,
      ) => ReturnType;
    };
  }
}

function buildRegex(query: string, opts: FindOptions): RegExp | null {
  if (!query) return null;
  // Escape regex metacharacters so the input is treated as a literal.
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Whole-word: use Unicode-aware lookaround so accented letters and
  // non-Latin scripts (Somali, Arabic, CJK, etc.) match correctly.
  // JavaScript's `\b` only knows [A-Za-z0-9_], which would refuse to
  // whole-word-match "café" or "Somalidha".
  const pattern = opts.wholeWord
    ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`
    : escaped;
  const flags = (opts.caseSensitive ? "gu" : "giu");
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

/**
 * Walk every text node in the document and collect regex matches
 * with their absolute ProseMirror positions. Matches never cross
 * text-node boundaries, which matches how word processors behave.
 */
function scanDocument(
  doc: PMNode,
  query: string,
  options: FindOptions,
): MatchRange[] {
  const rx = buildRegex(query, options);
  if (!rx) return [];
  const out: MatchRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return true;
    rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(node.text)) !== null) {
      if (m[0].length === 0) {
        rx.lastIndex += 1;
        continue;
      }
      out.push({ from: pos + m.index, to: pos + m.index + m[0].length });
    }
    return true;
  });
  return out;
}

function buildDecorations(
  doc: PMNode,
  matches: MatchRange[],
  activeIndex: number,
): DecorationSet {
  if (matches.length === 0) return DecorationSet.empty;
  const decos = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class:
        i === activeIndex
          ? "somverba-find-match somverba-find-match--active"
          : "somverba-find-match",
    }),
  );
  return DecorationSet.create(doc, decos);
}

export const FindReplace = Extension.create({
  name: "findReplace",

  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findReplacePluginKey,
        state: {
          init: (): FindState => ({
            query: "",
            options: {},
            matches: [],
            activeIndex: -1,
            decorations: DecorationSet.empty,
          }),
          apply(tr, prev): FindState {
            const meta = tr.getMeta(findReplacePluginKey) as
              | Partial<FindState>
              | undefined;
            let next: FindState = prev;

            if (meta && "query" in meta) {
              const query = meta.query ?? "";
              const options = meta.options ?? prev.options;
              if (!query) {
                next = {
                  query: "",
                  options,
                  matches: [],
                  activeIndex: -1,
                  decorations: DecorationSet.empty,
                };
              } else {
                const matches = scanDocument(tr.doc, query, options);
                const activeIndex = matches.length > 0 ? 0 : -1;
                next = {
                  query,
                  options,
                  matches,
                  activeIndex,
                  decorations: buildDecorations(tr.doc, matches, activeIndex),
                };
              }
            } else if (meta && "activeIndex" in meta) {
              const activeIndex = meta.activeIndex ?? -1;
              next = {
                ...prev,
                activeIndex,
                decorations: buildDecorations(
                  tr.doc,
                  prev.matches,
                  activeIndex,
                ),
              };
            } else if (tr.docChanged && prev.query) {
              // Rescan when the doc changes while a query is active.
              const matches = scanDocument(tr.doc, prev.query, prev.options);
              const activeIndex =
                matches.length === 0
                  ? -1
                  : Math.min(prev.activeIndex, matches.length - 1);
              next = {
                ...prev,
                matches,
                activeIndex,
                decorations: buildDecorations(tr.doc, matches, activeIndex),
              };
            } else if (tr.docChanged) {
              next = {
                ...prev,
                decorations: prev.decorations.map(tr.mapping, tr.doc),
              };
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            const plugin = findReplacePluginKey.getState(state) as
              | FindState
              | undefined;
            return plugin?.decorations ?? null;
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setFindQuery:
        (query: string, options: FindOptions = {}) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(findReplacePluginKey, { query, options }));
          }
          return true;
        },
      clearFindQuery:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(findReplacePluginKey, { query: "" }));
          }
          return true;
        },
      selectNextMatch:
        () =>
        ({ tr, state, dispatch }) => {
          const s = findReplacePluginKey.getState(state) as
            | FindState
            | undefined;
          if (!s || s.matches.length === 0) return false;
          const next = (s.activeIndex + 1) % s.matches.length;
          if (dispatch) {
            dispatch(
              tr.setMeta(findReplacePluginKey, { activeIndex: next }),
            );
          }
          return true;
        },
      selectPrevMatch:
        () =>
        ({ tr, state, dispatch }) => {
          const s = findReplacePluginKey.getState(state) as
            | FindState
            | undefined;
          if (!s || s.matches.length === 0) return false;
          const prev =
            (s.activeIndex - 1 + s.matches.length) % s.matches.length;
          if (dispatch) {
            dispatch(
              tr.setMeta(findReplacePluginKey, { activeIndex: prev }),
            );
          }
          return true;
        },
      replaceCurrentMatch:
        (replacement: string) =>
        ({ tr, state, dispatch }) => {
          const s = findReplacePluginKey.getState(state) as
            | FindState
            | undefined;
          if (!s || s.activeIndex < 0) return false;
          const match = s.matches[s.activeIndex];
          if (!match) return false;
          if (dispatch) {
            tr.insertText(replacement, match.from, match.to);
            // Advance the meta so the next match becomes active after
            // the plugin's `apply` rescans the doc.
            tr.setMeta(findReplacePluginKey, {
              query: s.query,
              options: s.options,
            });
            dispatch(tr);
          }
          return true;
        },
      replaceAllMatches:
        (query: string, replacement: string, options: FindOptions = {}) =>
        ({ tr, state, dispatch }) => {
          const matches = scanDocument(state.doc, query, options);
          if (matches.length === 0) return false;
          if (dispatch) {
            // Walk backwards so earlier positions stay valid while we
            // splice later ranges — insertText mutates document length
            // and would invalidate forward offsets otherwise.
            for (let i = matches.length - 1; i >= 0; i--) {
              const m = matches[i];
              tr.insertText(replacement, m.from, m.to);
            }
            tr.setMeta(findReplacePluginKey, { query: "", options: {} });
            dispatch(tr);
          }
          return true;
        },
    };
  },
});

/**
 * Read the current find-state from the plugin. `useEditorState` in
 * the dialog re-runs this on every transaction so the "N of M"
 * counter tracks selection + doc changes automatically.
 */
export function readFindState(
  editor: import("@tiptap/react").Editor | null,
): FindState | null {
  if (!editor) return null;
  return (
    (findReplacePluginKey.getState(editor.state) as FindState | undefined) ??
    null
  );
}
