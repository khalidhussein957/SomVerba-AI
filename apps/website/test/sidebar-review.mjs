import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

// Isolated production preview. Only synthetic local sessions and in-memory API
// fixtures are used; no database, AI provider or payment service is contacted.
const session = {
  user: {
    id: "sidebar-preview",
    name: "Preview writer",
    email: "writer@example.test",
    emailVerified: true,
  },
};
const backend = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/postgres/auth/get-session")
    res.end(JSON.stringify(session));
  else {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: "Unexpected preview request" }));
  }
});
await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${backend.address().port}`;
const port = Number(process.env.SIDEBAR_REVIEW_PORT ?? 3310);
const url = `http://127.0.0.1:${port}`;
const child = spawn(
  process.execPath,
  [
    resolve("apps/website/node_modules/next/dist/bin/next"),
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    String(port),
  ],
  {
    cwd: resolve("apps/website"),
    windowsHide: true,
    env: { ...process.env, NEON_AUTH_URL: origin, SOMVERBA_API_ORIGIN: origin },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let logs = "";
child.stdout.on("data", (chunk) => (logs += chunk));
child.stderr.on("data", (chunk) => (logs += chunk));
let browser;
try {
  let ready = false;
  for (let i = 0; i < 30; i++) {
    if (child.exitCode !== null) throw Error(logs);
    try {
      await fetch(url + "/icon.png", {
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
      });
      ready = true;
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  if (!ready) throw Error("Preview server failed to start: " + logs);
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let role = "admin",
    created = false,
    searches = 0,
    creates = 0,
    chats = 0;
  const docs = Array.from({ length: 8 }, (_, i) => ({
    _id: "fixture-" + i,
    id: "fixture-" + i,
    title: i === 7 ? "Older distinctive draft" : "Research draft " + (i + 1),
    updatedAt: Date.now() - i * 100000,
    workspaceId: "fixture-workspace",
    role: "admin",
    archived: false,
    revision: 0,
    contentJson: JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph" }],
    }),
  }));
  const sources = [];
  const paper = {
    title: "Attention Is All You Need",
    authors: ["Ashish Vaswani"],
    year: 2017,
    provider: "arxiv",
    externalId: "1706.03762",
    url: "https://arxiv.org/abs/1706.03762",
    abstract: "A paper about attention-based sequence models.",
  };
  const workspace = () => ({
    _id: "fixture-workspace",
    name: "Research workspace",
    personal: false,
    role,
  });
  await context.route("**/api/postgres/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname.replace("/api/postgres/", "");
    let body = {};
    try {
      body = req.postDataJSON() ?? {};
    } catch {}
    let result;
    if (path === "auth/get-session") result = session;
    else if (path === "admin/access") result = { isAdmin: false };
    else if (path === "account") result = { planKey: "pro" };
    else if (path === "billing/usage")
      result = {
        planKey: "pro",
        planName: "Pro",
        smallQuota: 500,
        largeQuota: 200,
        smallCount: 23,
        largeCount: 7,
        credits: 45,
        maxInputChars: 10000,
      };
    else if (path === "inbox")
      result = { items: [], nextCursor: null, unreadCount: 0 };
    else if (path === "workspace-ops") {
      const op = body.operation;
      if (op === "workspaces.listMine") result = [workspace()];
      else if (op === "workspaces.ensureMinePersonal")
        result = "fixture-workspace";
      else if (op === "onboarding.status")
        result = {
          document: created,
          source: sources.length > 0,
          chat: false,
          review: false,
        };
      else if (op === "documents.list") result = docs;
      else result = [];
    } else if (path.startsWith("editor/")) {
      const op = path.slice("editor/".length);
      if (op === "workspaces.listMine") result = [workspace()];
      else if (op === "documents.listForWorkspace") {
        const filtered = docs.filter((doc) =>
          doc.title.toLowerCase().includes((body.search ?? "").toLowerCase()),
        );
        const offset = Number(body.paginationOpts.cursor ?? 0),
          limit = body.paginationOpts.numItems;
        result = {
          page: filtered.slice(offset, offset + limit),
          isDone: filtered.length <= offset + limit,
          continueCursor: String(offset + limit),
        };
      } else if (op === "documents.create") {
        assert.equal(role, "admin");
        assert.equal(body.workspaceId, "fixture-workspace");
        creates++;
        created = true;
        docs.unshift({
          ...docs[0],
          _id: "fixture-new-document",
          id: "fixture-new-document",
          title: "New preview document",
        });
        result = "fixture-new-document";
      } else if (op === "documents.get")
        result =
          docs.find((doc) => doc._id === (body.id ?? body.documentId)) ??
          docs[0];
      else if (op === "ai.research.search") {
        searches++;
        result = [paper];
      } else if (op === "researchSources.saveSearchResult") {
        sources.push({
          ...paper,
          _id: "fixture-source",
          content: paper.abstract,
        });
        result = "fixture-source";
      } else if (op === "researchSources.listForWorkspace") result = sources;
      else if (op === "researchSources.listPageForWorkspace")
        result = { page: sources, isDone: true, continueCursor: "1" };
      else if (op === "citationImport.importRefs") {
        assert.ok(body.text.includes("TY  - JOUR"));
        sources.push({
          _id: "fixture-import",
          title: "Imported reference",
          authors: ["Preview author"],
          content: "",
        });
        result = {
          inserted: 1,
          duplicates: 0,
          skipped: 0,
          trimmed: 0,
          format: "ris",
        };
      } else if (op === "users.myUsage")
        result = { maxInputChars: 10000, allowedIntents: [], planName: "Pro" };
      else if (op === "citations.audit")
        result = { missing: [], unusedSources: [] };
      else result = [];
    } else if (path === "ai/conversations" && req.method() === "POST") {
      chats++;
      result = { id: "16bb1b95-96cf-46fc-a915-284e5ea0b914" };
    } else if (path.startsWith("ai/conversations"))
      result = { items: [], nextCursor: null };
    else if (path.startsWith("ai/")) throw Error("The review must not run AI");
    else result = [];
    await route.fulfill({ json: result });
  });
  await page.goto(url + "/en/dashboard/library", { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "Library", exact: true }),
  ).toBeVisible();
  const rail = page.locator('[data-slot="sidebar"][data-state]');
  for (const label of [
    "Home",
    "Documents",
    "Projects",
    "Library",
    "Find papers",
    "AI Chat",
  ])
    await expect(
      rail.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  await expect(
    rail.getByRole("link", { name: "Analytics", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Search the academic web", exact: true }),
  ).toHaveCount(0);
  await expect(rail.getByText("0/4", { exact: true })).toBeVisible();
  await expect(rail.getByText("477", { exact: true })).toBeVisible();
  await rail.getByText("Recent documents", { exact: true }).click();
  await rail
    .getByRole("textbox", { name: "Search documents" })
    .fill("Older distinctive");
  await expect(
    rail.getByRole("link", { name: "Older distinctive draft" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  for (const label of [
    "New document",
    "New academic project",
    "New AI conversation",
    "Upload a source",
  ])
    await expect(
      page.getByRole("menuitem", { name: label, exact: true }),
    ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "New document", exact: true })
    .click();
  await page.waitForURL("**/en/dashboard/documents/fixture-new-document");
  assert.equal(creates, 1);
  await page.goto(url + "/en/dashboard/find-papers", {
    waitUntil: "networkidle",
  });
  await expect(
    page.getByRole("heading", { name: "Find papers", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Import references" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", {
      name: "Access to education in Somalia",
      exact: true,
    })
    .click();
  assert.equal(searches, 0);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(
    page.getByText("Attention Is All You Need", { exact: true }),
  ).toBeVisible();
  assert.equal(searches, 1);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.goto(url + "/en/dashboard/library", { waitUntil: "networkidle" });
  await expect(
    page.getByText("Attention Is All You Need", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Import RIS/BibTeX", { exact: true })
    .setInputFiles({
      name: "reference.ris",
      mimeType: "text/plain",
      buffer: Buffer.from("TY  - JOUR\nTI  - Imported reference\nER  -\n"),
    });
  await expect(
    page.getByText("Imported reference", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("2/4", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New AI conversation" }).click();
  await page.waitForURL("**/en/dashboard/ai-assistant?conversation=*");
  assert.equal(chats, 1);
  await page.goto(url + "/en/dashboard/help", { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "Keyboard shortcuts" }),
  ).toBeVisible();
  if (
    !(await rail.getByRole("textbox", { name: "Search documents" }).isVisible())
  )
    await rail.getByText("Recent documents", { exact: true }).click();
  await rail.getByRole("textbox", { name: "Search documents" }).click();
  await page.keyboard.press("Control+b");
  await expect(rail).toHaveAttribute("data-state", "expanded");
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("Control+b");
  await expect(rail).toHaveAttribute("data-state", "collapsed");
  await page.keyboard.press("Control+b");
  await page.goto(url + "/en/dashboard/workspace", {
    waitUntil: "networkidle",
  });
  await page.waitForURL("**/en/dashboard");
  await expect(
    page.locator("main").getByText("New preview document", { exact: true }),
  ).toBeVisible();
  await page.goto(url + "/en/dashboard/help", { waitUntil: "networkidle" });
  const screenshots = process.env.LANDING_SCREENSHOT_DIR;
  if (screenshots)
    await page.screenshot({animations:"disabled", path: screenshots + "/sidebar-desktop.png" });
  role = "viewer";
  await page.goto(url + "/en/dashboard/library", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "New document", exact: true }),
  ).toHaveAttribute("data-disabled");
  await page.keyboard.press("Escape");
  role = "admin";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForTimeout(350);
  if (screenshots)
    await page.screenshot({animations:"disabled", path: screenshots + "/sidebar-mobile.png" });
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Find papers", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.waitForURL("**/en/dashboard/find-papers");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page
    .getByRole("combobox", { name: "Choose language" })
    .selectOption("so");
  await page.waitForURL("**/so/dashboard/find-papers");
  await expect(
    page.getByRole("heading", { name: "Raadi maqaallo", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Fur ama xidh baarka dhinaca" })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("link", { name: "Maktabadda", exact: true }),
  ).toHaveAttribute("href", "/so/dashboard/library");
  await page.waitForTimeout(350);
  if (screenshots)
    await page.screenshot({animations:"disabled", path: screenshots + "/sidebar-somali-mobile.png" });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: navigation, role controls, global document search, creation, research separation, saving/importing, real setup state, usage, shortcuts, mobile and Soomaali.",
  );
} finally {
  await browser?.close();
  child.kill();
  await new Promise((resolve) => backend.close(resolve));
}
