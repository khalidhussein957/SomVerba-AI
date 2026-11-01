import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, test} from "vitest";
import {FormattedAnswer, answerUrl} from "./formatted-answer";

test("AI Markdown preserves readable structure and source links without executing untrusted content", () => {
  const html = renderToStaticMarkup(createElement(FormattedAnswer, {content: '# Outline\n\n**Question**\n\n- First\n- Second\n\n[Paper](https://arxiv.org/abs/1706.03762)\n\n[Unsafe](javascript:alert%281%29)\n\n![Tracking image](https://example.com/pixel)\n\n<script>alert(1)</script>'}));
  expect(html).toContain('<h3>Outline</h3>');
  expect(html).toContain('<strong>Question</strong>');
  expect(html).toContain('<li>First</li>');
  expect(html).toContain('href="https://arxiv.org/abs/1706.03762"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).not.toMatch(/<script|<img|href="javascript:/);
});

test("answer links reject credentials, relative paths and executable schemes", () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', '//example.com', '/admin', 'https://user:secret@example.com']) expect(answerUrl(url)).toBe('');
  expect(answerUrl('https://example.com/paper?q=test#page-3')).toBe('https://example.com/paper?q=test#page-3');
});
