import { Document, HeadingLevel, Paragraph, TextRun } from "docx";

/** Approved chapter text only. Preliminary pages and institution-specific
 * formatting remain the student's responsibility. */
export function defenceBookDocument(text: string) {
  const [title, ...blocks] = text.split("\n\n");
  return new Document({ sections: [{ children: [
    new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
    ...blocks.map(block => /^Chapter \d+:/.test(block)
      ? new Paragraph({ text: block, heading: HeadingLevel.HEADING_1, pageBreakBefore: true })
      : new Paragraph({ children: block.split("\n").map((line, index) => new TextRun({ text: line, break: index ? 1 : 0 })) })),
  ] }] });
}
