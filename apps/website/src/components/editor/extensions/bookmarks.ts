import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Named bookmarks + cross-references. Two atoms:
 *
 *   Bookmark        — inline anchor with a human-friendly `name`
 *                     attribute. Rendered as a small marker so users
 *                     can see where their bookmarks live; in exports
 *                     it becomes an `<a id="…">` anchor.
 *   CrossReference  — inline atom that resolves to a bookmark by
 *                     name and renders the bookmark's index /
 *                     surrounding heading text. Clicking scrolls
 *                     the doc to the target bookmark.
 *
 * Names are user-supplied strings (unique per doc — we don't enforce
 * uniqueness in the schema; the last-wins). This is enough to build
 * "see also" links, "as noted in §X above" references, etc.
 *
 * Commands:
 *   editor.commands.insertBookmark({ name })
 *   editor.commands.insertCrossReference({ name })
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    bookmarks: {
      insertBookmark: (opts: { name: string }) => ReturnType;
      insertCrossReference: (opts: { name: string }) => ReturnType;
    };
  }
}

export const Bookmark = Node.create({
  name: "bookmark",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      name: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-name") ?? "",
        renderHTML: (attrs: { name: string }) => ({
          "data-name": attrs.name,
          id: attrs.name ? `sv-bookmark-${slugify(attrs.name)}` : undefined,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "a[data-bookmark]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(HTMLAttributes, {
        "data-bookmark": "true",
        class: "sv-bookmark",
        title: `Bookmark: ${node.attrs.name}`,
      }),
      "🔖",
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("a");
      dom.setAttribute("data-bookmark", "true");
      dom.className = "sv-bookmark";
      const name = String(node.attrs.name ?? "");
      dom.setAttribute("data-name", name);
      if (name) dom.id = `sv-bookmark-${slugify(name)}`;
      dom.textContent = "🔖";
      dom.title = `Bookmark: ${name}`;
      return { dom };
    };
  },
});

export const CrossReference = Node.create({
  name: "crossReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      name: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-name") ?? "",
        renderHTML: (attrs: { name: string }) => ({
          "data-name": attrs.name,
          href: attrs.name ? `#sv-bookmark-${slugify(attrs.name)}` : "#",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "a[data-xref]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(HTMLAttributes, {
        "data-xref": "true",
        class: "sv-xref",
      }),
      `→ ${String(node.attrs.name ?? "")}`,
    ];
  },

  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement("a");
      dom.setAttribute("data-xref", "true");
      dom.className = "sv-xref";
      const name = String(node.attrs.name ?? "");
      dom.setAttribute("data-name", name);
      dom.href = `#sv-bookmark-${slugify(name)}`;
      dom.textContent = `→ ${name}`;
      dom.title = `Cross-reference: ${name}`;
      dom.onclick = (ev) => {
        ev.preventDefault();
        // Scope target lookup to the owning ProseMirror so a version-
        // preview clone with matching IDs doesn't hijack the jump.
        const owner = dom.closest(".ProseMirror");
        const target =
          owner?.querySelector<HTMLElement>(
            `#sv-bookmark-${CSS.escape(slugify(name))}`,
          ) ?? null;
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          editor.commands.focus();
        }
      };
      return { dom };
    };
  },
});

/**
 * Commands-only extension holding insertBookmark + insertCrossReference.
 * Must be an Extension (not a Node) — a schema-less Node.create would
 * corrupt the schema at editor init.
 */
import { Extension } from "@tiptap/core";

export const BookmarkCommands = Extension.create({
  name: "bookmarkCommands",
  addCommands() {
    return {
      insertBookmark:
        ({ name }: { name: string }) =>
        ({ chain }) => {
          const cleaned = name?.trim();
          if (!cleaned) return false;
          return chain()
            .focus()
            .insertContent({ type: "bookmark", attrs: { name: cleaned } })
            .run();
        },
      insertCrossReference:
        ({ name }: { name: string }) =>
        ({ chain }) => {
          const cleaned = name?.trim();
          if (!cleaned) return false;
          return chain()
            .focus()
            .insertContent({
              type: "crossReference",
              attrs: { name: cleaned },
            })
            .run();
        },
    };
  },
});

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
