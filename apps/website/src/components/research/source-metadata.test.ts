import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SourceMetadata } from "./source-metadata";

test("renders access location separately with unknown license and provider observations", () => {
  const html = renderToStaticMarkup(createElement(SourceMetadata, {
    openAccess: { url: "https://repository.example/paper.pdf", version: "acceptedVersion" },
    provenance: [{ provider: "openalex", externalId: "W1", retrievedAt: 0,
      title: "Alternate title", authors: ["Researcher"], abstract: "A different abstract" }],
  }));
  expect(html).toContain('href="https://repository.example/paper.pdf"');
  expect(html).toContain("Open-access copy");
  expect(html).toContain("unknown");
  expect(html).toContain("acceptedVersion");
  expect(html).toContain("Source provenance (1)");
  expect(html).toContain("Alternate title");
  expect(html).toContain("1970-01-01");
  expect(html).toContain("A different abstract");
});

test("escapes provider text and suppresses unsafe or missing access links", () => {
  const html = renderToStaticMarkup(createElement(SourceMetadata, {
    openAccess: { url: "javascript:alert(1)" },
    provenance: [{ provider: "crossref", externalId: "id", retrievedAt: 0,
      title: "<script>alert(1)</script>", authors: [] }],
  }));
  expect(html).not.toContain("href=");
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(renderToStaticMarkup(createElement(SourceMetadata, {}))).not.toContain("Open-access copy");
});
