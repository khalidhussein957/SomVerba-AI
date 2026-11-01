import { Mark, type Node } from "@tiptap/pm/model";
import { ChangeSet } from "@tiptap/pm/changeset";
import { Transform, type Step } from "@tiptap/pm/transform";

// Compact only ranges touched by pending edits. Replacing the entire document
// turns unchanged text into a deletion when collaboration rebases the retry.
export function correctedSteps(base: Node, current: Node, pending: readonly Step[]): readonly Step[] {
  const changes = ChangeSet.create(base).addSteps(current, pending.map(step => step.getMap()), null);
  const transform = new Transform(base);
  try {
    for (const change of [...changes.changes].reverse()) {
      transform.replace(change.fromA, change.toA, current.slice(change.fromB, change.toB));
    }
    // Step maps omit mark/attribute changes. Reconcile these after compacting
    // content, using formatting steps rather than replacing unchanged text.
    current.descendants((node, pos) => {
      if (!node.isText) {
        const existing = transform.doc.nodeAt(pos);
        if (existing && existing.type === node.type && !existing.sameMarkup(node)) {
          transform.setNodeMarkup(pos, node.type, node.attrs, node.marks);
        }
      } else {
        const end = pos + node.nodeSize;
        transform.doc.nodesBetween(pos, end, (existing, start) => {
          if (!existing.isInline || Mark.sameSet(existing.marks, node.marks)) return;
          const from = Math.max(pos, start), to = Math.min(end, start + existing.nodeSize);
          transform.removeMark(from, to);
          for (const mark of node.marks) transform.addMark(from, to, mark);
        });
      }
    });
    // Never silently drop an edit if structural compaction is unsupported.
    if (transform.doc.eq(current)) return transform.steps;
  } catch { /* Structural edits may not be representable as flat replacements. */ }
  return pending;
}
