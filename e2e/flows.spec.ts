import { signUp, signInOrUp, convexAs } from "./auth";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

// The two core product flows, end to end against the local test
// backend (see playwright.config.ts): real UI, real Convex functions,
// fake AI (AI_FAKE) and no email verification (E2E_TEST).

const digits = () => String(Math.floor(1e8 + Math.random() * 9e8));

/** Open the editor panel on the AI tab (persisted UI store) so typing
 *  doesn't fire the auto grammar check, which spends a credit once the
 *  free allowance is 0. Takes effect on the next navigation. */
async function panelOnAiTab(page: Page) {
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("somverba:ui") ?? "{}");
    const state = { ...saved.state, editorPanelOpen: true, editorPanelTab: "ai" };
    localStorage.setItem("somverba:ui", JSON.stringify({ ...saved, state }));
  });
}

async function newDocument(page: Page, text: string) {
  await page.goto("/dashboard/documents");
  await page.getByRole("button", { name: "New document" }).click();
  await page.waitForURL(/\/dashboard\/documents\/[a-z0-9]+$/);
  const editor = page.locator(".sv-editor-root");
  await editor.click();
  await page.keyboard.type(text);
  return editor;
}

/** POST a SNAP webhook signed with the SNAP_WEBHOOK_SECRET that
 *  setup-backend.mjs sets. */
async function deliverSnapWebhook(request: APIRequestContext, body: string) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", "whsec_e2e_local").update(`${t}.${body}`).digest("hex");
  const res = await request.post("http://127.0.0.1:3211/billing/snap/webhook", {
    data: body,
    headers: { "Content-Type": "application/json", "X-SNAP-Signature": `t=${t},v1=${v1}` },
  });
  expect(res.status()).toBe(200);
}

/** buyPack against a stub SNAP checkout endpoint (SNAP_API_BASE_URL on
 *  the test backend); returns the pending order's checkout metadata. */
async function buyCreditPack(
  convex: ConvexHttpClient,
  packKey: string,
  workspaceId?: Id<"workspaces">,
) {
  let metadata: Record<string, string> | undefined;
  const stub = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      metadata = JSON.parse(body).metadata;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: `cs_e2e_${digits()}`, url: "http://127.0.0.1:4455/pay" }));
    });
  });
  await new Promise<void>((r) => stub.listen(4455, "127.0.0.1", r));
  try {
    await convex.action(api.credits.buyPack, { packKey, workspaceId });
  } finally {
    stub.close();
  }
  return metadata!;
}

const tool = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Editor tools" }).getByRole("button", {
    name,
    exact: true,
  });

test("writing: rewrite with AI, accept, mark a claim", async ({ page }) => {
  await signUp(page, `writer-${digits()}@example.test`);
  const editor = await newDocument(page, "Sleep improve memory in student.");

  await page.keyboard.press("Control+A");
  await tool(page, "AI").click();
  await page.getByRole("button", { name: "Improve", exact: true }).click();
  await expect(page.getByText(/^Improved:/).first()).toBeVisible();
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(editor).toContainText("Improved:");

  await page.keyboard.press("Control+A");
  await tool(page, "Claims").click();
  await page.getByRole("button", { name: "Mark selection as claim" }).click();
  await expect(page.getByText("1 claim · 1 unsupported")).toBeVisible();
  await expect(editor.locator("[data-claim-id]")).toHaveCount(1);
});

test("research: a claim becomes supported by a source", async ({ page }) => {
  // ADMIN_EMAILS on the test backend: lets this user pick its own plan
  // (Find evidence is a paid-plan feature) through the admin API.
  await signInOrUp(page, "e2e-admin@example.test");
  const editor = await newDocument(page, "Regular sleep improves memory.");

  await page.keyboard.press("Control+A");
  await tool(page, "Claims").click();
  await page.getByRole("button", { name: "Mark selection as claim" }).click();
  await expect(page.getByText("1 claim · 1 unsupported")).toBeVisible();

  // Seed a source + paid plan through the app's own public API, as the
  // signed-in user (there's no manual-source page yet).
  const convex = await convexAs(page);
  const me = await convex.query(api.users.currentUser, {});
  await convex.mutation(api.admin.setUserPlan, {
    userId: me!._id,
    planKey: "academic",
  });
  const documentId = page.url().split("/").pop() as Id<"documents">;
  // The admin account (and its workspace) persists across runs, so
  // this run's source needs its own title.
  const title = `Sleep and memory study ${digits()}`;
  const doc = await convex.query(api.documents.get, { id: documentId });
  await convex.mutation(api.researchSources.create, {
    workspaceId: doc!.workspaceId!,
    title,
    content: "Participants who slept regularly recalled 23% more words.",
  });

  await page.getByRole("button", { name: "Find evidence" }).click();
  // Earlier runs' sources are in the workspace too: any count will do.
  await expect(page.getByText(/^Supported · \d+ sources?$/)).toBeVisible();
  await expect(page.getByText(title)).toBeVisible();
  await expect(editor.locator("[data-claim-id]")).toHaveCount(1);
});

test("ai check: flags a passage worth reviewing", async ({ page }) => {
  // AI check is a paid-plan feature: the admin picks its own plan.
  await signInOrUp(page, "e2e-admin@example.test");
  const convex = await convexAs(page);
  const me = await convex.query(api.users.currentUser, {});
  await convex.mutation(api.admin.setUserPlan, {
    userId: me!._id,
    planKey: "academic",
  });
  const first = "In today's fast-paced world, sleep matters.";
  await newDocument(page, `${first} Students recall more after rest.`);

  await tool(page, "AI check").click();
  const panel = page.getByRole("button", { name: "Check document" }).locator("..");
  await page.getByRole("button", { name: "Check document" }).click();
  await expect(page.getByText("1 worth reviewing")).toBeVisible();
  await expect(
    page.getByText("Pattern-based hints, not proof. Writing can match these patterns"),
  ).toBeVisible();
  await expect(page.getByText("Generic phrasing.")).toBeVisible();
  // Hints only: no score or verdict anywhere in the panel.
  await expect(panel).not.toContainText(/\d+%|AI-generated|written by AI/i);

  await page.getByRole("button", { name: first, exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe(first);

  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("button", { name: first, exact: true })).toHaveCount(0);
  await expect(page.getByText("Generic phrasing.")).toHaveCount(0);
});

test("projects: one project holds several documents", async ({ page }) => {
  await signUp(page, `student-${digits()}@example.test`);
  await page.goto("/dashboard/projects");
  await page.getByLabel("Guided defence book").uncheck();
  await page.getByPlaceholder("New project title…").fill("Final year project");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForURL(/\/dashboard\/projects\/[a-z0-9]+$/);
  const projectUrl = page.url();

  // The project starts with its main document.
  await page.getByRole("button", { name: "Documents" }).click();
  await expect(page.getByText(/^Main document ·/)).toBeVisible();

  // Add a second document to the project; it opens in the editor.
  await page.getByRole("button", { name: "New document" }).click();
  await page.waitForURL(/\/dashboard\/documents\/[a-z0-9]+$/);

  // Back on the project, both are listed.
  await page.goto(projectUrl);
  await page.getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("link", { name: /Final year project/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Untitled/ })).toBeVisible();
});

test("collaboration: two open editors see each other's edits live", async ({
  page,
  context,
}) => {
  await signUp(page, `pair-${digits()}@example.test`);
  const editorA = await newDocument(page, "Written in tab A.");
  // Same signed-in user in a second tab: a separate sync client.
  const pageB = await context.newPage();
  await pageB.goto(page.url());
  const editorB = pageB.locator(".sv-editor-root");
  await expect(editorB).toContainText("Written in tab A.");

  await editorB.click();
  await pageB.keyboard.press("Control+End");
  await pageB.keyboard.type(" Added in tab B.");
  await expect(editorA).toContainText("Added in tab B.");

  await page.keyboard.press("Control+End");
  await page.keyboard.type(" And back in A.");
  await expect(editorB).toContainText("And back in A.");

  // Sync status: once the steps are confirmed the header settles on
  // "Saved" in both tabs (not stuck on "Saving…").
  for (const p of [page, pageB]) {
    await expect(p.getByText("Saved", { exact: true })).toBeVisible();
    await expect(p.getByText("Saving…")).toHaveCount(0);
  }

  // Saved without the old whole-document autosave: survives a reload.
  await pageB.close();
  await page.reload();
  await expect(editorA).toContainText("Added in tab B. And back in A.");
});

test("presence: each editor sees the other person", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const nameA = `Ada ${digits()}`;
  const nameB = `Bo ${digits()}`;
  const emailB = `guest-${digits()}@example.test`;
  await signUp(pageA, `host-${digits()}@example.test`, nameA);
  await signUp(pageB, emailB, nameB);
  await newDocument(pageA, "Shared draft.");
  const docUrl = pageA.url();
  const documentId = docUrl.split("/").pop() as Id<"documents">;

  // Share: A invites B to the doc's workspace, B accepts (public API).
  const asA = await convexAs(pageA);
  const doc = await asA.query(api.documents.get, { id: documentId });
  const { invitationId } = await asA.mutation(api.workspaces.inviteByEmail, {
    workspaceId: doc!.workspaceId!,
    email: emailB,
    role: "editor",
  });
  const asB = await convexAs(pageB);
  await asB.mutation(api.workspaceInvitations.accept, {
    invitationId: invitationId!,
  });

  await pageB.goto(docUrl);
  await expect(pageB.locator(".sv-editor-root")).toContainText("Shared draft.");

  const avatar = (page: Page, name: string) =>
    page.locator(`[data-slot="avatar"][title="${name}"]`);
  await expect(avatar(pageA, nameB)).toBeVisible();
  await expect(avatar(pageB, nameA)).toBeVisible();
  await expect(avatar(pageA, nameA)).toHaveCount(0);
  await expect(avatar(pageB, nameB)).toHaveCount(0);

  // B leaves: gone from A's header (disconnect, or the heartbeat timeout).
  await ctxB.close();
  await expect(avatar(pageA, nameB)).toHaveCount(0, { timeout: 60_000 });
  await ctxA.close();
});

for (const delayedPrefetch of [false, true]) {
  test(`cursors: each editor sees the other's caret${delayedPrefetch ? " while a document prefetch is pending" : ""}`, async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const nameA = `Ada ${digits()}`;
    const nameB = `Bo ${digits()}`;
    const emailB = `guest-${digits()}@example.test`;
    await signUp(pageA, `host-${digits()}@example.test`, nameA);
    await signUp(pageB, emailB, nameB);
    // Auth retries have dedicated tests. Capture every error from editor
    // creation onward, including invitation, prefetch and shared navigation.
    const consoleErrors: string[] = [];
    for (const [who, p] of [["A", pageA], ["B", pageB]] as const) {
      p.on("console", (m) => {
        if (m.type() === "error") consoleErrors.push(`${who}: ${m.text()}`);
      });
      p.on("pageerror", (e) => consoleErrors.push(`${who}: ${e.message}`));
    }
    const editorA = await newDocument(pageA, "Shared cursor draft.");
    const docUrl = pageA.url();
    const documentId = docUrl.split("/").pop() as Id<"documents">;

    let releasePrefetch = () => {};
    let prefetchStarted = false;
    const documentPath = new URL(docUrl).pathname;
    if (delayedPrefetch) {
      const gate = new Promise<void>(resolve => { releasePrefetch = resolve; });
      await pageB.route(url => url.pathname === documentPath && url.searchParams.has("_rsc"), async route => {
        if (!prefetchStarted && route.request().headers()["next-router-prefetch"] === "1") {
          prefetchStarted = true;
          await gate;
        }
        await route.continue();
      });
    }

    const asA = await convexAs(pageA);
    // The joining editor must load the existing snapshot, not try to seed
    // version 1 again from the newer, already-saved document content.
    await expect.poll(async () =>
      (await asA.query(api.documents.get, { id: documentId }))?.contentJson,
    ).toContain("Shared cursor draft.");
    const doc = await asA.query(api.documents.get, { id: documentId });
    const { invitationId } = await asA.mutation(api.workspaces.inviteByEmail, {
      workspaceId: doc!.workspaceId!,
      email: emailB,
      role: "editor",
    });
    await (await convexAs(pageB)).mutation(api.workspaceInvitations.accept, {
      invitationId: invitationId!,
    });

    // Keep the current document alive: a hard goto can cancel its in-flight
    // Next.js prefetch and WebKit reports that cancellation as a page error.
    const sharedDocument = pageB.locator(`a[href="${documentPath}"]`);
    await expect(sharedDocument).toBeVisible();
    if (delayedPrefetch) {
      await expect.poll(() => prefetchStarted).toBe(true);
      await sharedDocument.evaluate(link => {
        Object.assign(window, { sharedDocumentClicked: false });
        link.addEventListener("click", () => {
          Object.assign(window, { sharedDocumentClicked: true });
        }, { once: true });
      });
    }
    try {
      await Promise.all([
        sharedDocument.click(),
        ...(delayedPrefetch ? [expect.poll(() => pageB.evaluate(() =>
          (window as unknown as { sharedDocumentClicked?: boolean }).sharedDocumentClicked,
        )).toBe(true).then(releasePrefetch)] : []),
      ]);
      await expect(pageB).toHaveURL(docUrl);
      if (delayedPrefetch) {
        // A full navigation would discard the marker and hide the race again.
        expect(await pageB.evaluate(() =>
          (window as unknown as { sharedDocumentClicked?: boolean }).sharedDocumentClicked,
        )).toBe(true);
      }
    } finally {
      releasePrefetch();
    }
    const editorB = pageB.locator(".sv-editor-root");
    await expect(editorB).toContainText("Shared cursor draft.");
    await editorB.click();
    await pageB.keyboard.press("Control+End");
    await editorA.click();
    await pageA.keyboard.press("Control+Home");

    // The caret label is a widget inside the editor carrying the name.
    const label = (editor: typeof editorA, name: string) =>
      editor.getByText(name, { exact: true });
    await expect(label(editorA, nameB)).toBeVisible();
    await expect(label(editorB, nameA)).toBeVisible();
    await expect(label(editorA, nameA)).toHaveCount(0);
    await expect(label(editorB, nameB)).toHaveCount(0);

    // Select the word through the native browser selection API. Cross-window
    // keyboard focus can drop Ctrl+Shift+ArrowRight on Firefox/WebKit.
    await pageB.bringToFront();
    await editorB.focus();
    await editorB.evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !text.textContent?.startsWith("Shared")) text = walker.nextNode();
      if (!text) throw new Error("Shared text is missing from the editor");
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, "Shared".length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await expect.poll(() => pageB.evaluate(() => window.getSelection()?.toString()))
      .toMatch(/^Shared\s*$/);
    const highlight = editorA.locator('span[style*="background-color"]');
    await expect(highlight).toHaveCount(1);
    await expect(highlight).toHaveText(/^Shared\s*$/);

    expect(consoleErrors).toEqual([]);
    await ctxA.close();
    await ctxB.close();
  });
}

test("citations: Suggest offers a matching saved source and cites it", async ({
  page,
}) => {
  await signUp(page, `citer-${digits()}@example.test`);
  const sentence = "Regular sleep improves memory consolidation in students.";
  const editor = await newDocument(page, sentence);

  const convex = await convexAs(page);
  const documentId = page.url().split("/").pop() as Id<"documents">;
  const doc = await convex.query(api.documents.get, { id: documentId });
  const seed = (title: string, authors: string[], year: number, content: string) =>
    convex.mutation(api.researchSources.saveSearchResult, {
      workspaceId: doc!.workspaceId!,
      title,
      authors,
      year,
      content,
      origin: "manual",
    });
  await seed(
    "Sleep and memory consolidation",
    ["Matthew Walker"],
    2020,
    "Students who slept regularly consolidated more memory overnight.",
  );
  await seed(
    "Ocean acidification of coral reefs",
    ["Jane Reef"],
    2018,
    "Lower pH weakens coral skeletons across tropical oceans.",
  );

  // The cursor is still at the end of the sentence.
  await tool(page, "References").click();
  await expect(page.getByText(/^APA — 2$/)).toBeVisible();
  await page.getByRole("button", { name: "Suggest", exact: true }).click();
  const suggestion = page.getByRole("button", { name: /^Cite / });
  await expect(suggestion).toHaveCount(1);
  await expect(suggestion).toContainText("Cite (Walker, 2020)");

  await suggestion.click();
  await expect(editor).toContainText(
    "Regular sleep improves memory consolidation in students (Walker, 2020).",
  );
});

test("documents: the page lists the workspace's documents", async ({ page }) => {
  await signUp(page, `lister-${digits()}@example.test`);
  const titles = [1, 2, 3].map((i) => `Paged doc ${i} ${digits()}`);
  for (const title of titles) {
    await newDocument(page, "Body.");
    await page.getByPlaceholder("Untitled").fill(title);
    // The title saves on a 500ms debounce, after the body's "Saved":
    // wait for the server copy before navigating away.
    const id = page.url().split("/").pop() as Id<"documents">;
    const convex = await convexAs(page);
    await expect
      .poll(async () => (await convex.query(api.documents.get, { id }))?.title)
      .toBe(title);
  }
  const workspaces = await (await convexAs(page)).query(api.workspaces.listMine, {});
  await page.goto("/dashboard/documents");
  await expect(
    page.getByRole("heading", { level: 1, name: workspaces[0].name }),
  ).toBeVisible();
  for (const title of titles) {
    await expect(page.getByRole("link", { name: title })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
});

test("documents: past 40, Load more brings in the rest", async ({
  page,
  browser,
}) => {
  await signUp(page, `bulk-${digits()}@example.test`);
  const convex = await convexAs(page);
  const me = await convex.query(api.users.currentUser, {});
  // The free plan caps documents at 5: the admin lifts it.
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await signInOrUp(adminPage, "e2e-admin@example.test");
  await (await convexAs(adminPage)).mutation(api.admin.setUserPlan, {
    userId: me!._id,
    planKey: "academic",
  });
  await adminCtx.close();

  const [workspace] = await convex.query(api.workspaces.listMine, {});
  for (let i = 1; i <= 43; i++) {
    await convex.mutation(api.documents.create, {
      workspaceId: workspace._id,
      title: `Bulk ${String(i).padStart(2, "0")}`,
    });
  }
  await page.goto("/dashboard/documents");
  const cards = page.getByRole("link", { name: /^Bulk \d\d/ });
  await expect(cards).toHaveCount(40);
  // Newest first: the three oldest are on the next page.
  await expect(page.getByRole("link", { name: /^Bulk 01/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(cards).toHaveCount(43);
  await expect(page.getByRole("link", { name: /^Bulk 01/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
});

test("organization: admin sees and revokes a pending invite", async ({ page }) => {
  await signUp(page, `orgadmin-${digits()}@example.test`);
  await page.goto("/dashboard/organization");
  await page.getByRole("button", { name: "New organization" }).click();
  const orgName = `E2E University ${digits()}`;
  await page.getByPlaceholder("Name (e.g. Harvard Law School)").fill(orgName);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("heading", { name: orgName })).toBeVisible();

  // Nobody has this email yet: the invite stays pending.
  const invitee = `newcomer-${digits()}@example.test`;
  await page.getByPlaceholder("member@example.com").fill(invitee);
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  const pending = page
    .getByText("Pending invitations", { exact: true })
    .locator("..");
  const row = pending.getByRole("listitem").filter({ hasText: invitee });
  await expect(row).toBeVisible();
  await expect(row).toContainText("expires in 30 days");

  page.once("dialog", (d) => void d.accept());
  await row.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText(invitee)).toHaveCount(0);
  await expect(page.getByText("Pending invitations", { exact: true })).toHaveCount(0);
});

test("assistant: a new conversation gets a streamed reply", async ({ page }) => {
  await signUp(page, `chatter-${digits()}@example.test`);
  await page.goto("/dashboard/ai-assistant");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  const box = page.getByPlaceholder("Ask me anything about your writing…");
  await box.fill("How can I cite a journal article?");
  await page.getByRole("button", { name: "Send" }).click();
  // AI_FAKE echoes the message back as the assistant's reply.
  await expect(
    page.getByText("Improved: How can I cite a journal article?", { exact: true }),
  ).toBeVisible();
  await expect(box).toBeEnabled();
});

test("assistant: a refused message shows the error and keeps the text", async ({
  page,
}) => {
  await signUp(page, `refused-${digits()}@example.test`);
  await page.goto("/dashboard/ai-assistant");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  const box = page.getByPlaceholder("Ask me anything about your writing…");
  const error =
    "AI Assistant isn't on your Free plan. Upgrade your plan to use it.";
  await page.route("**/ai/chat/stream", (r) =>
    r.fulfill({
      status: 429,
      contentType: "application/json",
      body: JSON.stringify({ error }),
    }),
  );
  const text = "Please summarize my essay";
  await box.fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(error)).toBeVisible();
  await expect(box).toHaveValue(text);
  // No user bubble: the empty state is still showing. (getByText(text)
  // would match the textarea, which mirrors its value as text.)
  await expect(page.getByText("Say something to get started.")).toBeVisible();

  await page.unroute("**/ai/chat/stream");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(
    page.getByText(`Improved: ${text}`, { exact: true }),
  ).toBeVisible();
  await expect(box).toHaveValue("");
});

test("assistant: saved replies replace the streaming bubble before the stream closes", async ({ page }) => {
  await signUp(page, `stream-race-${crypto.randomUUID()}@example.test`);
  await page.goto("/dashboard/ai-assistant");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  // Persist the real reply, then keep its SSE connection open after its chunks.
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (!String(args[0]).endsWith("/ai/chat/stream") || !response.ok) return response;
      const frames = (await response.text()).split("\n\n").filter(Boolean);
      const chunks = frames.filter(frame => !JSON.parse(frame.slice(5)).done).join("\n\n") + "\n\n";
      const done = frames.filter(frame => JSON.parse(frame.slice(5)).done).join("\n\n") + "\n\n";
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode(chunks));
        Object.assign(window, { finishChatStream: () => { controller.enqueue(encoder.encode(done)); controller.close(); } });
      } }), { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  const box = page.getByPlaceholder("Ask me anything about your writing…");
  const text = "A deliberately repeated question";
  for (const count of [1, 2]) {
    const previousId = await page.evaluate(() => document.querySelector("[data-streaming-request-id]")?.getAttribute("data-streaming-request-id"));
    await box.fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("[data-streaming-request-id]")).toHaveAttribute("data-streaming-request-id", /.+/);
    if (previousId) await expect(page.locator("[data-streaming-request-id]")).not.toHaveAttribute("data-streaming-request-id", previousId);
    await expect(box).toBeDisabled();
    await expect(page.getByText(`Improved: ${text}`, { exact: true })).toHaveCount(count);
    await page.evaluate(() => (window as unknown as { finishChatStream: () => void }).finishChatStream());
    await expect(box).toBeEnabled();
    await expect(page.getByText(`Improved: ${text}`, { exact: true })).toHaveCount(count);
  }
});

test("assistant: partial replies stay in their conversation and become saved replies", async ({ page }) => {
  const question = "Explain this partial reply transition";
  const answer = `Improved: ${question}`;
  let holding = false;
  let released = false;
  const queued: (() => void)[] = [];
  // Delay the subscription update, not persistence, so the partial bubble
  // is definitely visible before the saved assistant message arrives.
  await page.routeWebSocket("**/api/**/sync", socket => {
    const server = socket.connectToServer();
    server.onMessage(message => {
      if (!released && String(message).includes(answer)) holding = true;
      if (holding) queued.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  await signUp(page, `partial-switch-${crypto.randomUUID()}@example.test`);
  const client = await convexAs(page);
  await client.mutation(api.chat.createConversation, { title: "Conversation A" });
  await client.mutation(api.chat.createConversation, { title: "Conversation B" });
  await page.goto("/dashboard/ai-assistant");
  const box = page.getByPlaceholder("Ask me anything about your writing…");
  for (const title of ["Conversation B", "Conversation A"]) {
    await page.getByRole("button", { name: new RegExp(title) }).click();
    await box.fill(`Existing history in ${title}`);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText(`Improved: Existing history in ${title}`, { exact: true })).toBeVisible();
    await expect(box).toBeEnabled();
  }
  await page.getByRole("button", { name: /Conversation A/ }).click();
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    let intercepted = false;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (intercepted || !String(args[0]).endsWith("/ai/chat/stream") || !response.ok) return response;
      intercepted = true;
      const frames = (await response.text()).split("\n\n").filter(Boolean).map(frame => JSON.parse(frame.slice(5)));
      const chunk = frames.find(frame => typeof frame.chunk === "string");
      const done = frames.find(frame => frame.done);
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chunk: "Improved: Explain", requestId: chunk.requestId })}\n\n`));
        Object.assign(window, { finishPartialStream: () => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(done)}\n\n`));
          controller.close();
        } });
      } }), { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  await box.fill(question);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Improved: Explain", { exact: true })).toBeVisible();
  await expect(box).toBeDisabled();
  released = true;
  holding = false;
  queued.splice(0).forEach(send => send());
  await expect(page.getByText(answer, { exact: true })).toHaveCount(1);
  await expect(page.getByText("Improved: Explain", { exact: true })).toHaveCount(0);
  await expect(box).toBeDisabled();
  // A second conversation can send while A's completion frame is still held.
  await page.getByRole("button", { name: /Conversation B/ }).click();
  await expect(page.getByText("Improved: Existing history in Conversation B", { exact: true })).toBeVisible();
  await expect(page.getByText("Improved: Explain", { exact: true })).toHaveCount(0);
  await expect(page.getByText(answer, { exact: true })).toHaveCount(0);
  await expect(box).toBeEnabled();
  await box.fill("An independent reply");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Improved: An independent reply", { exact: true })).toHaveCount(1);
  await expect(box).toBeEnabled();
  await page.getByRole("button", { name: /Conversation A/ }).click();
  await expect(box).toBeDisabled();
  await page.evaluate(() => (window as unknown as { finishPartialStream: () => void }).finishPartialStream());
  await expect(box).toBeEnabled();
  await expect(page.getByText(answer, { exact: true })).toHaveCount(1);
});

test("assistant: a mid-stream failure shows the error, box stays empty", async ({
  page,
}) => {
  await signUp(page, `midfail-${digits()}@example.test`);
  await page.goto("/dashboard/ai-assistant");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  const box = page.getByPlaceholder("Ask me anything about your writing…");
  await page.route("**/ai/chat/stream", (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"error":"Provider failed"}\n\n',
    }),
  );
  await box.fill("Anything at all");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Provider failed")).toBeVisible();
  await expect(box).toHaveValue("");
});

test("extension token: chat and rewrite streams accept it", async ({
  page,
  request,
}) => {
  await signUp(page, `ext-${digits()}@example.test`);
  const convex = await convexAs(page);
  const { token } = await convex.mutation(api.extension.mintForCurrentUser, {});
  const conversationId = await convex.mutation(api.chat.createConversation, {});
  const site = "http://127.0.0.1:3211";

  // No session auth, just the token in the body (as the popup sends it).
  const chat = await request.post(`${site}/ai/chat/stream`, {
    data: { conversationId, userMessage: "Hello there", extensionToken: token },
  });
  expect(chat.status()).toBe(200);
  expect(await chat.text()).toContain("Improved: Hello there");
  // Paginated, newest first.
  const { page: messages } = await convex.query(api.chat.listMessages, {
    conversationId,
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(messages.map((m) => m.role)).toEqual(["assistant", "user"]);

  const rewrite = await request.post(`${site}/ai/rewrite/stream`, {
    data: { text: "Sleep help memory.", intent: "improve", extensionToken: token },
  });
  expect(rewrite.status()).toBe(200);
  expect(await rewrite.text()).toContain("Improved:");

  const bad = await request.post(`${site}/ai/rewrite/stream`, {
    data: { text: "x", intent: "improve", extensionToken: "not-a-token" },
  });
  expect(bad.status()).toBe(401);
  const none = await request.post(`${site}/ai/chat/stream`, {
    data: { conversationId, userMessage: "hi" },
  });
  expect(none.status()).toBe(401);
});

test("title: a rename in one tab shows in the other, no auth errors", async ({
  page,
  context,
}) => {
  const authErrors: string[] = [];
  context.on("console", (m) => {
    if (m.type() === "error" && /Not authenticated/.test(m.text()))
      authErrors.push(m.text());
  });
  context.on("weberror", (e) => {
    if (/Not authenticated/.test(e.error().message)) authErrors.push(e.error().message);
  });
  await signUp(page, `titler-${digits()}@example.test`);
  await newDocument(page, "Title sync draft.");
  const pageB = await context.newPage();
  await pageB.goto(page.url());
  await expect(pageB.locator(".sv-editor-root")).toContainText("Title sync draft.");

  const title = `Renamed ${digits()}`;
  await page.getByPlaceholder("Untitled").fill(title);
  await expect(pageB.getByPlaceholder("Untitled")).toHaveValue(title);

  // A fresh load (presence waits for auth) logs no auth errors.
  await pageB.reload();
  await expect(pageB.getByPlaceholder("Untitled")).toHaveValue(title);
  await expect(pageB.locator(".sv-editor-root")).toContainText("Title sync draft.");
  await pageB.waitForTimeout(2000);
  expect(authErrors).toEqual([]);
});

test("google docs: rejects a non-Google link with a clear error", async ({
  page,
}) => {
  await signUp(page, `gdocs-${digits()}@example.test`);
  await page.goto("/dashboard/documents");
  await expect(page.getByText("No documents yet")).toBeVisible();

  await page.getByRole("button", { name: "Import from Google Docs" }).click();
  await page
    .getByRole("textbox", { name: "Google Docs link" })
    .fill("https://example.com/document/d/abcdefghijklmnopqrstuvwxyz");
  await page.getByRole("button", { name: "Import", exact: true }).click();

  // Rejected before any fetch: the friendly error, and no document.
  await expect(
    page.getByText("That isn't a Google Docs link. Paste a link like"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/documents$/);
  await expect(page.getByText("No documents yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeEnabled();
});

test("admin: sync actions from code", async ({ page }) => {
  await signInOrUp(page, "e2e-admin@example.test");
  const convex = await convexAs(page);
  await convex.mutation(api.admin.seedPlans, {});
  const proPlan = () =>
    convex
      .query(api.admin.listPlans, {})
      .then((plans) => plans.find((p) => p.key === "pro")!);
  const pro = await proPlan();
  await convex.mutation(api.admin.updatePlan, {
    planId: pro._id,
    patch: { allowedIntents: pro.allowedIntents.filter((i) => i !== "chat") },
  });

  await page.goto("/admin/subscriptions");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Sync actions from code" }).click();
  await expect(page.getByText(/pro: \+chat/)).toBeVisible();
  expect((await proPlan()).allowedIntents).toContain("chat");
});

test("citations: Suggest says when nothing matches", async ({ page }) => {
  await signUp(page, `nomatch-${digits()}@example.test`);
  await newDocument(page, "Regular sleep improves memory consolidation in students.");
  const convex = await convexAs(page);
  const documentId = page.url().split("/").pop() as Id<"documents">;
  const doc = await convex.query(api.documents.get, { id: documentId });
  await convex.mutation(api.researchSources.saveSearchResult, {
    workspaceId: doc!.workspaceId!,
    title: "Ocean acidification of coral reefs",
    authors: ["Jane Reef"],
    year: 2018,
    content: "Lower pH weakens coral skeletons across tropical oceans.",
    origin: "manual",
  });

  await tool(page, "References").click();
  await expect(page.getByText(/^APA — 1$/)).toBeVisible();
  await page.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(
    page.getByText("No matching sources. Save more sources in Research, then try again."),
  ).toBeVisible();
});

test("title: leaving with an unsaved title asks first", async ({ page }) => {
  await signUp(page, `leaver-${digits()}@example.test`);
  await newDocument(page, "Leave guard draft.");
  const titleBox = page.getByPlaceholder("Untitled");
  let seen: string | null = null;
  page.on("dialog", (d) => {
    seen = d.type();
    void d.accept();
  });

  // Typed and reloaded at once: the save is still pending, so it asks.
  await titleBox.click();
  await page.keyboard.type(`Pending ${digits()}`);
  await page.reload();
  expect(seen).toBe("beforeunload");

  // Typed, then given time to save: leaves without asking.
  seen = null;
  await titleBox.click();
  await page.keyboard.press("ControlOrMeta+a");
  const title = `Saved ${digits()}`;
  await page.keyboard.type(title);
  const convex = await convexAs(page);
  const documentId = page.url().split("/").pop() as Id<"documents">;
  await expect
    .poll(async () => (await convex.query(api.documents.get, { id: documentId }))?.title)
    .toBe(title);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(titleBox).toHaveValue(title);
  expect(seen).toBeNull();
});

test("subscription: paid invoice webhook activates the plan", async ({
  page,
  browser,
}) => {
  // A stub SNAP API (SNAP_API_BASE_URL on the test backend, see
  // setup-backend.mjs) hands startCheckout a customer, a subscription
  // and a draft invoice that gets a pay link once sent.
  const { createServer } = await import("node:http");
  const { createHmac } = await import("node:crypto");
  const run = digits();
  const subId = `sub_e2e_${run}`;
  const invoiceId = `in_e2e_${run}`;
  const payUrl = `http://127.0.0.1:4455/pay/${invoiceId}`;
  let sent = false;
  const stub = createServer((req, res) => {
    const json = (body: unknown) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };
    const url = req.url ?? "";
    if (url.startsWith("/pay/")) {
      res.setHeader("Content-Type", "text/html");
      return res.end("<h1>Stub SNAP invoice</h1>");
    }
    if (req.method === "POST" && url === "/v1/customers") {
      return json({ id: `cus_e2e_${run}` });
    }
    if (req.method === "POST" && url === "/v1/subscriptions") {
      return json({ id: subId, latest_invoice_id: invoiceId });
    }
    if (req.method === "POST" && url === `/v1/invoices/${invoiceId}/send`) {
      sent = true;
      return json({ id: invoiceId });
    }
    if (req.method === "GET" && url === `/v1/invoices/${invoiceId}`) {
      return json({ id: invoiceId, hosted_invoice_url: sent ? payUrl : null });
    }
    res.statusCode = 404;
    json({ error: { message: `stub: no route ${req.method} ${url}` } });
  });
  await new Promise<void>((r) => stub.listen(4455, "127.0.0.1", r));
  try {
    // The admin gives Pro a SNAP monthly price id.
    const adminPage = await browser.newPage();
    await signInOrUp(adminPage, "e2e-admin@example.test");
    const admin = await convexAs(adminPage);
    await admin.mutation(api.admin.seedPlans, {});
    const pro = (await admin.query(api.admin.listPlans, {})).find(
      (p) => p.key === "pro",
    )!;
    await admin.mutation(api.admin.updatePlan, {
      planId: pro._id,
      patch: { snapPriceIdMonthly: "price_e2e_pro_month" },
    });
    await adminPage.close();

    await signUp(page, `subscriber-${run}@example.test`);
    await page.goto("/dashboard/subscription");
    await page
      .locator("div.rounded-2xl")
      .filter({ has: page.getByText("pro", { exact: true }) })
      .getByRole("button", { name: "Upgrade" })
      .click();
    await page.waitForURL(payUrl);

    // Unpaid: pending, still free, with the pay link.
    await page.goto("/dashboard/subscription");
    await expect(page.getByText("Status: incomplete")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Pay first invoice" }),
    ).toHaveAttribute("href", payUrl);
    const convex = await convexAs(page);
    const effectivePlan = async () =>
      (await convex.query(api.users.myUsage, { now: Date.now() }))?.planKey;
    expect(await effectivePlan()).toBe("free");

    const t = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: `evt_e2e_${run}`,
      type: "invoice.paid",
      created_at: t,
      data: {
        object: {
          id: invoiceId,
          subscription_id: subId,
          customer_id: `cus_e2e_${run}`,
          amount_due: 1200,
          currency: "usd",
          status: "paid",
          paid_at: t,
        },
      },
    });
    const v1 = createHmac("sha256", "whsec_e2e_local")
      .update(`${t}.${body}`)
      .digest("hex");
    const res = await fetch("http://127.0.0.1:3211/billing/snap/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SNAP-Signature": `t=${t},v1=${v1}`,
      },
      body,
    });
    expect(res.status).toBe(200);

    await expect(page.getByText("Status: incomplete")).toBeHidden();
    await expect(page.getByRole("link", { name: "Pay first invoice" })).toBeHidden();
    await expect(page.getByText(/^Pro/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Current plan" })).toBeVisible();
    expect(await effectivePlan()).toBe("pro");

    // Deleted is terminal: a later `subscription.updated` → active is
    // ignored, recorded, and shown on the admin page.
    const sub = { id: subId, customer_id: `cus_e2e_${run}` };
    await deliverSnapWebhook(page.request, JSON.stringify({
      id: `evt_e2e_del_${run}`, type: "subscription.deleted", created_at: t + 1,
      data: { object: { ...sub, status: "canceled" } },
    }));
    await expect.poll(effectivePlan).toBe("free");
    await deliverSnapWebhook(page.request, JSON.stringify({
      id: `evt_e2e_late_${run}`, type: "subscription.updated", created_at: t + 2,
      data: { object: { ...sub, status: "active" } },
    }));
    const adminView = await browser.newPage();
    await signInOrUp(adminView, "e2e-admin@example.test");
    await adminView.goto("/admin/subscriptions");
    await expect(
      adminView.getByText("ignored: illegal status transition canceled -> active").first(),
    ).toBeVisible();
    expect(await effectivePlan()).toBe("free");
    await adminView.close();
  } finally {
    stub.close();
  }
});

test("credits: a paid pack shows up and pays for actions after the allowance", async ({
  page,
  request,
}) => {
  await signUp(page, `credits-${digits()}@example.test`);
  const convex = await convexAs(page);

  await page.goto("/dashboard/subscription");
  const card = page.locator("div.rounded-2xl", { hasText: "AI credits" }).first();
  const balance = card.locator("p.text-2xl");
  await expect(balance).toHaveText(/^0\s*credits$/);
  await expect(card.getByRole("button", { name: "Buy" })).toHaveCount(3);
  for (const [n, price] of [["100", "$2.00"], ["500", "$8.00"], ["1,000", "$15.00"]]) {
    await expect(card.getByText(`${n} credits`, { exact: true })).toBeVisible();
    await expect(card.getByText(price, { exact: true })).toBeVisible();
  }

  // A pending order, then its completed payment as SNAP would report it
  // (signed with the SNAP_WEBHOOK_SECRET that setup-backend.mjs sets).
  const metadata = await buyCreditPack(convex, "credits_100");
  const body = JSON.stringify({
    id: `evt_e2e_${digits()}`,
    type: "payment.succeeded",
    livemode: false,
    data: { object: { id: `pay_e2e_${digits()}`, amount: 200, metadata } },
  });
  const deliver = () => deliverSnapWebhook(request, body);
  await deliver();
  await page.reload();
  await expect(balance).toHaveText(/^100\s*credits$/);
  await expect(card.getByText(/· Bought$/)).toBeVisible();
  await expect(card.getByText("+100", { exact: true })).toBeVisible();

  // A redelivery doesn't grant it twice.
  await deliver();
  await page.reload();
  await expect(balance).toHaveText(/^100\s*credits$/);
  await expect(card.getByText(/· Bought$/)).toHaveCount(1);

  // With the free allowance at 0 (global on this backend; restored
  // below), a rewrite spends one credit.
  const adminPage = await page.context().browser()!.newPage();
  await signInOrUp(adminPage, "e2e-admin@example.test");
  const admin = await convexAs(adminPage);
  await admin.mutation(api.admin.seedPlans, {});
  const free = (await admin.query(api.admin.listPlans, {})).find((p) => p.key === "free")!;
  await admin.mutation(api.admin.updatePlan, {
    planId: free._id,
    patch: { monthlyQuotaSmall: 0 },
  });
  try {
    await panelOnAiTab(page);
    await newDocument(page, "Sleep improve memory in student.");
    await page.keyboard.press("Control+A");
    await tool(page, "AI").click();
    await page.getByRole("button", { name: "Improve", exact: true }).click();
    await expect(page.getByText(/^Improved:/).first()).toBeVisible();
    await expect
      .poll(async () => (await convex.query(api.credits.myBalance, {}))?.balance)
      .toBe(99);
  } finally {
    await admin.mutation(api.admin.updatePlan, {
      planId: free._id,
      patch: { monthlyQuotaSmall: free.monthlyQuotaSmall },
    });
    await adminPage.close();
  }
  await page.goto("/dashboard/subscription");
  await expect(balance).toHaveText(/^99\s*credits$/);
  await expect(card.getByText(/· Used$/)).toBeVisible();
});

test("credits: costs per feature are shown and an admin override changes the charge", async ({
  page,
  browser,
  request,
}) => {
  const adminPage = await browser.newPage();
  await signInOrUp(adminPage, "e2e-admin@example.test");
  const admin = await convexAs(adminPage);
  await admin.mutation(api.admin.seedPlans, {});
  const free = (await admin.query(api.admin.listPlans, {})).find((p) => p.key === "free")!;
  try {
    // The admin sets Improve to 2 in the Credits per action grid.
    await adminPage.goto("/admin/subscriptions");
    const grid = adminPage.locator("div.rounded-2xl", { hasText: "Credits per action" });
    const improveCost = grid.getByLabel("Improve", { exact: true });
    await improveCost.fill("2");
    await improveCost.blur();
    await expect(adminPage.getByText("Improve: 2 credits.")).toBeVisible();

    // A new user sees it in the cost list.
    await signUp(page, `costs-${digits()}@example.test`);
    const convex = await convexAs(page);
    await page.goto("/dashboard/subscription");
    const card = page.locator("div.rounded-2xl", { hasText: "AI credits" }).first();
    await card.getByText("See costs").click();
    await expect(
      card.locator("li", { has: page.getByText("Improve", { exact: true }) }),
    ).toHaveText(/^Improve\s*2$/);

    // A 100-credit pack, no free allowance: one Improve spends 2.
    await deliverSnapWebhook(
      request,
      JSON.stringify({
        id: `evt_e2e_${digits()}`,
        type: "payment.succeeded",
        livemode: false,
        data: {
          object: {
            id: `pay_e2e_${digits()}`,
            amount: 200,
            metadata: await buyCreditPack(convex, "credits_100"),
          },
        },
      }),
    );
    await expect
      .poll(async () => (await convex.query(api.credits.myBalance, {}))?.balance)
      .toBe(100);
    await admin.mutation(api.admin.updatePlan, {
      planId: free._id,
      patch: { monthlyQuotaSmall: 0 },
    });
    await panelOnAiTab(page);
    await newDocument(page, "Sleep improve memory in student.");
    await page.keyboard.press("Control+A");
    await tool(page, "AI").click();
    await page.getByRole("button", { name: "Improve", exact: true }).click();
    await expect(page.getByText(/^Improved:/).first()).toBeVisible();
    await expect
      .poll(async () => (await convex.query(api.credits.myBalance, {}))?.balance)
      .toBe(98);
  } finally {
    await admin.mutation(api.admin.updatePlan, {
      planId: free._id,
      patch: { monthlyQuotaSmall: free.monthlyQuotaSmall },
    });
    await admin.mutation(api.admin.updateCreditCost, { feature: "improve", cost: 1 });
    await adminPage.close();
  }
});

test("workspace credits: a Team admin buys for the workspace and members spend them", async ({
  page,
  browser,
  request,
}) => {
  const run = digits();
  const adminPage = await browser.newPage();
  await signInOrUp(adminPage, "e2e-admin@example.test");
  const admin = await convexAs(adminPage);
  await admin.mutation(api.admin.seedPlans, {});
  // No admin API sets `isTeamPlan`, so a dedicated team plan goes in
  // once through the CLI (this local anonymous backend only).
  if (!(await admin.query(api.admin.listPlans, {})).some((p) => p.key === "e2e_team")) {
    const file = join(tmpdir(), `e2e-team-plan-${run}.jsonl`);
    writeFileSync(file, JSON.stringify({
      key: "e2e_team", displayName: "E2E Team", monthlyQuotaSmall: 5000,
      monthlyQuotaLarge: 2000, maxInputChars: 12000, smallThresholdChars: 1000,
      smallModel: "gemini-3.1-flash-lite", largeModel: "gemini-3.8-flash",
      allowedIntents: ["improve"], includedSeats: 5, isTeamPlan: true,
    }));
    execFileSync(
      process.execPath,
      ["node_modules/convex/bin/main.js", "import", "--table", "plans", "--append", "-y", file],
      { stdio: "ignore", env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" } },
    );
  }

  // A workspace the admin owns, put on the team plan by SNAP's webhook.
  const workspaceId = await admin.mutation(api.workspaces.createWorkspace, {
    name: `E2E Team ${run}`,
  });
  await deliverSnapWebhook(request, JSON.stringify({
    id: `evt_e2e_ws_${run}`, type: "subscription.updated",
    created_at: Math.floor(Date.now() / 1000),
    data: { object: {
      id: `sub_e2e_ws_${run}`, customer_id: `cus_e2e_ws_${run}`, status: "active",
      metadata: { workspaceId, planKey: "e2e_team", seats: "5" },
    } },
  }));

  // A member joins through an invitation.
  const memberName = `Member ${run}`;
  await signUp(page, `wsmember-${run}@example.test`, memberName);
  const member = await convexAs(page);
  const { invitationId } = await admin.mutation(api.workspaces.inviteByEmail, {
    workspaceId, email: `wsmember-${run}@example.test`, role: "editor",
  });
  await member.mutation(api.workspaceInvitations.accept, { invitationId: invitationId! });

  // The admin sees the workspace card with Buy, and buys 100.
  await adminPage.evaluate((id) => {
    const saved = JSON.parse(localStorage.getItem("somverba:ui") ?? "{}");
    const state = { ...saved.state, activeWorkspaceId: id };
    localStorage.setItem("somverba:ui", JSON.stringify({ ...saved, state }));
  }, workspaceId);
  await adminPage.goto("/dashboard/workspace/billing");
  const card = adminPage.locator("div.rounded-2xl", { hasText: "AI credits (workspace)" });
  const balance = card.locator("p.text-2xl");
  await expect(balance).toHaveText(/^0\s*credits$/);
  await expect(card.getByRole("button", { name: "Buy" })).toHaveCount(3);
  await deliverSnapWebhook(request, JSON.stringify({
    id: `evt_e2e_${digits()}`, type: "payment.succeeded", livemode: false,
    data: { object: {
      id: `pay_e2e_${digits()}`, amount: 200,
      metadata: await buyCreditPack(admin, "credits_100", workspaceId),
    } },
  }));
  await expect(balance).toHaveText(/^100\s*credits$/);
  const wsBalance = async () =>
    (await admin.query(api.credits.workspaceBalance, { workspaceId })).balance;
  expect((await member.query(api.credits.myBalance, {}))?.balance).toBe(0);

  // Allowance at 0: the member's Improve in a workspace document spends
  // the workspace's credit (their own balance is 0, so it can't be theirs).
  const free = (await admin.query(api.admin.listPlans, {})).find((p) => p.key === "free")!;
  await admin.mutation(api.admin.updatePlan, {
    planId: free._id,
    patch: { monthlyQuotaSmall: 0 },
  });
  try {
    const docId = await member.mutation(api.documents.create, { workspaceId });
    await page.goto("/dashboard");
    await panelOnAiTab(page);
    await page.goto(`/dashboard/documents/${docId}`);
    const editor = page.locator(".sv-editor-root");
    await editor.click();
    await page.keyboard.type("Sleep improve memory in student.");
    await page.keyboard.press("Control+A");
    await tool(page, "AI").click();
    await page.getByRole("button", { name: "Improve", exact: true }).click();
    await expect(page.getByText(/^Improved:/).first()).toBeVisible();
    await expect.poll(wsBalance).toBe(99);
    expect((await member.query(api.credits.myBalance, {}))?.balance).toBe(0);
  } finally {
    await admin.mutation(api.admin.updatePlan, {
      planId: free._id,
      patch: { monthlyQuotaSmall: free.monthlyQuotaSmall },
    });
  }
  await expect(balance).toHaveText(/^99\s*credits$/);
  await expect(card.getByText(new RegExp(`· Used · ${memberName}$`))).toBeVisible();
  await adminPage.close();
});
