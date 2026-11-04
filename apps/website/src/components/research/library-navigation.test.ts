import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, test} from "vitest";
import {LibraryNavigation} from "./library-navigation";

test.each(["library", "citations"] as const)("%s keeps both library routes reachable and identifies the current page", active => {
  const html = renderToStaticMarkup(createElement(LibraryNavigation, {active}));
  expect(html).toContain('href="/dashboard/library"');
  expect(html).toContain('href="/dashboard/citations"');
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  const currentLink = html.match(/<a\b[^>]*aria-current="page"[^>]*>/)?.[0];
  expect(currentLink).toContain(`href="/dashboard/${active}"`);
  expect(html).not.toContain('/dashboard/find-papers');
});
