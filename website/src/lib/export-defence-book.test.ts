// @vitest-environment node
import { Buffer } from "node:buffer";
import { Packer } from "docx";
import mammoth from "mammoth";
import { expect, test } from "vitest";
import { defenceBookDocument } from "./export-defence-book";

test.each([5, 7])("Word export includes all %i chapters, including text beyond review-preview limits", async count => {
  const chapters = Array.from({ length: count }, (_, i) => `Chapter ${i + 1}: Topic ${i + 1}\n\n${"Research evidence. ".repeat(150)}\nConclusion ${i + 1}`);
  const text = ["Student defence book", ...chapters].join("\n\n");
  const buffer = Buffer.from(await Packer.toArrayBuffer(defenceBookDocument(text)));
  const { value } = await mammoth.extractRawText({ buffer });
  expect(value).toContain("Student defence book");
  for (let i = 1; i <= count; i++) {
    expect(value).toContain(`Chapter ${i}: Topic ${i}`);
    expect(value).toContain(`Conclusion ${i}`);
  }
  expect(value.indexOf("Chapter 1:")).toBeLessThan(value.indexOf(`Chapter ${count}:`));
});
