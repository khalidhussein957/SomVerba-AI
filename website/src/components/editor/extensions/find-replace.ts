import { Extension } from "@tiptap/core";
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
 * `useFindState(editor)` (in find-replace-ui.tsx) reads the plugin
 * state so the modal can show "3 of 12" style counts.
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
  const pattern = opts.wholeWord ? `\\b${escaped}\\b` : escaped;
  const flags = opts.caseSensitive ? "g" : "gi";
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

function scanMatches(
  docText: string,
  query: string,
  options: FindOptions,
): MatchRange[] {
  const rx = buildRegex(query, options);
  if (!rx) return [];
  const out: MatchRange[] = [];
  let match: RegExpExecArray | null;
  while ((match = rx.exec(docText)) !== null) {
    if (match[0].length === 0) {
      rx.lastIndex += 1;
      continue;
    }
    out.push({ from: match.index + 1, to: match.index + 1 + match[0].length });
  }
  return out;
}

/**
 * ProseMirror walks nodes to build the text index. We keep it simple
 * and use `state.doc.textBetween` with a `\0` block separator so
 * every character position lines up 1:1 with the doc positions
 * (paragraph boundaries take up one character).
 */
function docText(doc: import("@tiptap/pm/model").Node): string {
  return doc.textBetween(0, doc.content.size, "\0", "\0");
}

function buildDecorations(
  matches: MatchRange[],
  activeIndex: number,
): DecorationSet {
  const decos: Decoration[] = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class:
        i === activeIndex
          ? "somverba-find-match somverba-find-match--active"
          : "somverba-find-match",
    }),
  );
  return DecorationSet.empty.add(
    // biome-ignore lint/complexity/noUselessTypeConstraint: DecorationSet doesn't care about the doc arg for empty
    { nodeSize: 0 } as unknown as import("@tiptap/pm/model").Node,
    decos,
  );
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
                const text = docText(tr.doc);
                const matches = scanMatches(text, query, options);
                const activeIndex = matches.length > 0 ? 0 : -1;
                next = {
                  query,
                  options,
                  matches,
                  activeIndex,
                  decorations: buildDecorations(matches, activeIndex),
                };
              }
            } else if (meta && "activeIndex" in meta) {
              const activeIndex = meta.activeIndex ?? -1;
              next = {
                ...prev,
                activeIndex,
                decorations: buildDecorations(prev.matches, activeIndex),
              };
            } else if (tr.docChanged && prev.query) {
              // Rescan when the doc changes while a query is active.
              const text = docText(tr.doc);
              const matches = scanMatches(text, prev.query, prev.options);
              const activeIndex =
                matches.length === 0
                  ? -1
                  : Math.min(prev.activeIndex, matches.length - 1);
              next = {
                ...prev,
                matches,
                activeIndex,
                decorations: buildDecorations(matches, activeIndex),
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
          const text = docText(state.doc);
          const matches = scanMatches(text, query, options);
          if (matches.length === 0) return false;
          if (dispatch) {
            // Walk backwards so earlier ranges stay stable while we
            // splice later ones.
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
 * Read the current find-state from the plugin without subscribing to
 * every editor transaction. The Find & Replace modal uses this + a
 * `selectionUpdate` re-tick to render the "3 of 12" indicator.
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
