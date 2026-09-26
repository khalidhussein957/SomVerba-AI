/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import { afterEach, describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

async function setup() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  const alice = await t.run((ctx) =>
    ctx.db.insert("users", { email: "alice-gdocs@example.com" }),
  );
  return { t, asAlice: t.withIdentity({ subject: alice, issuer: "test" }) };
}

const DOC_URL =
  "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_-012345/edit?usp=sharing";

afterEach(() => vi.unstubAllGlobals());

describe("importDocx.fromGoogleDocs", () => {
  test("imports a public doc into a new document", async () => {
    const { asAlice } = await setup();
    const docx = await Packer.toArrayBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({
                text: "Heading",
                heading: HeadingLevel.HEADING_1,
              }),
              new Paragraph("Hello from Google Docs"),
            ],
          },
        ],
      }),
    );
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://docs.google.com/")
        ? new Response(null, {
            status: 307,
            headers: {
              location: "https://doc-0s-docs.googleusercontent.com/export/x",
            },
          })
        : new Response(docx, {
            headers: {
              "content-type":
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "content-disposition":
                "attachment; filename=\"My Essay.docx\"; filename*=UTF-8''My%20Essay.docx",
            },
          }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { json, title } = await asAlice.action(
      api.importDocx.fromGoogleDocs,
      {
        url: DOC_URL,
      },
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_-012345/export?format=docx",
    );
    expect(title).toBe("My Essay");
    expect(json).toContain("Hello from Google Docs");

    // Same client flow as "Upload .docx": create, then fill.
    const id = await asAlice.mutation(api.documents.create, { title });
    await asAlice.mutation(api.documents.updateContent, {
      id,
      contentJson: json,
    });
    const doc = await asAlice.query(api.documents.get, { id });
    expect(doc?.title).toBe("My Essay");
    expect(doc?.contentJson).toContain("Hello from Google Docs");
  });

  test("rejects non-Google URLs without fetching", async () => {
    const { t, asAlice } = await setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of [
      "https://evil.example.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit",
      "http://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit",
      "https://docs.google.com.evil.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz",
      "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz",
      "http://169.254.169.254/latest/meta-data",
    ]) {
      await expect(
        asAlice.action(api.importDocx.fromGoogleDocs, { url }),
      ).rejects.toThrow(/isn't a Google Docs link/);
    }
    await expect(
      t.action(api.importDocx.fromGoogleDocs, { url: DOC_URL }),
    ).rejects.toThrow(/Not authenticated/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a private doc's sign-in page gives a friendly error", async () => {
    const { asAlice } = await setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html>Sign in</html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    );
    await expect(
      asAlice.action(api.importDocx.fromGoogleDocs, { url: DOC_URL }),
    ).rejects.toThrow(/isn't public/);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://accounts.google.com/ServiceLogin" },
          }),
      ),
    );
    await expect(
      asAlice.action(api.importDocx.fromGoogleDocs, { url: DOC_URL }),
    ).rejects.toThrow(/isn't public/);
  });

  test("refuses redirects off Google, off https, and oversized bodies", async () => {
    const { asAlice } = await setup();
    for (const location of [
      "https://evil-googleusercontent.com/x",
      "https://googleusercontent.com.evil.com/x",
      "http://doc-0s-docs.googleusercontent.com/x",
      "https://169.254.169.254/x",
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(null, { status: 302, headers: { location } }),
        ),
      );
      await expect(
        asAlice.action(api.importDocx.fromGoogleDocs, { url: DOC_URL }),
      ).rejects.toThrow(/redirected somewhere unexpected/);
    }
    // No Content-Length (streamed body) larger than the cap.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              pull(c) {
                c.enqueue(new Uint8Array(1024 * 1024));
              },
            }),
            {
              headers: {
                "content-type":
                  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              },
            },
          ),
      ),
    );
    await expect(
      asAlice.action(api.importDocx.fromGoogleDocs, { url: DOC_URL }),
    ).rejects.toThrow(/too large/);
  });
});
