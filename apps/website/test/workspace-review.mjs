import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {resolve} from "node:path";
import {mkdirSync} from "node:fs";
import {chromium, expect} from "@playwright/test";

// Synthetic local account, documents and AI responses. Never use a real database/provider.
const before = process.argv.includes("--before");
const output = "apps/website/.next/workspace-review";
mkdirSync(output, {recursive: true});
const session = {user: {id: "workspace-preview", name: "Preview writer", email: "writer@example.test", emailVerified: true}};
const backend = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/api/postgres/auth/get-session") response.end(JSON.stringify(session));
  else {response.statusCode = 500; response.end(JSON.stringify({error: "Unexpected fixture request"}));}
});
await new Promise(done => backend.listen(0, "127.0.0.1", done));
const backendOrigin = `http://127.0.0.1:${backend.address().port}`;
const port = Number(process.env.WORKSPACE_REVIEW_PORT ?? 3312);
const origin = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [resolve("apps/website/node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: resolve("apps/website"), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: {...process.env, NEON_AUTH_URL: backendOrigin, SOMVERBA_API_ORIGIN: backendOrigin},
});
let logs = "", browser;
child.stdout.on("data", chunk => {logs += chunk;});
child.stderr.on("data", chunk => {logs += chunk;});
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) throw Error(logs);
    try {await fetch(origin + "/icon.png", {signal: AbortSignal.timeout(1000)}); ready = true; break;}
    catch {await new Promise(done => setTimeout(done, 250));}
  }
  if (!ready) throw Error("Fixture server did not start: " + logs);
  browser = await chromium.launch({channel: "msedge", headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, reducedMotion: "reduce"});
  await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {value: {writeText: async value => {window.__copiedAnswer = value;}}}));
  const workspaceId = "40000000-0000-4000-8000-000000000001";
  const threadId = "50000000-0000-4000-8000-000000000001";
  const docs = ["Research proposal", "Literature review", "Methodology notes"].map((title, index) => ({_id: `document-${index}`, title, updatedAt: Date.now() - index * 86400000, workspaceId, role: "editor", archived: false}));
  const answer = "## A starting outline\n\n**Research question:** How can attention models support Somali language research?\n\n- Introduce the research question.\n- Explain the method.\n- Compare your findings.\n\nRead [Attention Is All You Need](https://arxiv.org/abs/1706.03762).";
  const conversations = [{id: threadId, title: "Research outline", updatedAt: new Date().toISOString(), createdAt: new Date().toISOString()}];
  const messages = new Map([[threadId, [{id: "2", role: "assistant", content: answer, requestId: "response-preview", model: "preview-model", createdAt: new Date().toISOString()}, {id: "1", role: "user", content: "Help me outline my research.", createdAt: new Date().toISOString()}]]]);
  let plan = "pro", role = "editor", streams = 0, created = 0, streamFailure = false, persistReplies = true, messageReads = 0, accountFailure = false;
  const queuedMessages = new Map();
  let delayStream = false, releaseStream;
  const paginatedId = "60000000-0000-4000-8000-000000000001";
  await context.route("**/api/postgres/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace("/api/postgres/", "");
    let body = {}; try {body = request.postDataJSON() ?? {};} catch {}
    let data = [];
    if (path === "auth/get-session") data = session;
    else if (path === "admin/access") data = {isAdmin: false};
    else if (path === "account") {if (accountFailure) {await route.fulfill({status: 503, json: {error: "Account unavailable"}}); return;} data = {planKey: plan};}
    else if (path === "inbox") data = {items: [], nextCursor: null, unreadCount: 0};
    else if (path === "billing/usage") data = {planKey: plan, planName: "Pro", smallQuota: 500, largeQuota: 200, smallCount: 23, largeCount: 7, credits: 45, maxInputChars: 10000};
    else if (path === "workspace-ops") {
      if (body.operation === "workspaces.listMine") data = [{_id: workspaceId, name: "Research workspace", personal: false, role}];
      else if (body.operation === "workspaces.ensureMinePersonal") data = workspaceId;
      else if (body.operation === "onboarding.status") data = {document: true, source: false, chat: true, review: false};
    } else if (path === "editor/documents.listForWorkspace") data = {page: docs, isDone: true, continueCursor: "3"};
    else if (path === "editor/documents.create") {created++; data = "document-created";}
    else if (path === "editor/documents.get") data = {...docs[0], _id: "document-created", contentJson: JSON.stringify({type: "doc", content: [{type: "paragraph"}]}), revision: 0};
    else if (path === "ai/conversations" && request.method() === "GET") data = {items: conversations, nextCursor: null};
    else if (path === "ai/conversations" && request.method() === "POST") {
      data = {id: body.requestId}; conversations.unshift({id: data.id, title: "New chat", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()}); messages.set(data.id, []);
    } else if (/^ai\/conversations\/[^/]+\/messages$/.test(path)) {messageReads++; const id = path.split("/")[2], rows = messages.get(id) ?? []; const cursor = new URL(request.url()).searchParams.get("cursor"); data = id === paginatedId ? {items: cursor ? rows.slice(50) : rows.slice(0,50), nextCursor: cursor ? null : "50"} : {items: rows, nextCursor: null};}
    else if (path.endsWith("/remove") && path.startsWith("ai/conversations/")) {
      const index = conversations.findIndex(item => item.id === path.split("/")[2]); if (index >= 0) conversations.splice(index, 1); data = {removed: true};
    } else if (path === "ai/stream") {
      streams++;
      if (delayStream) await new Promise(done => {releaseStream = done;});
      if (streamFailure === true) {await route.fulfill({status: 503, json: {error: "Preview provider unavailable"}}); return;}
      const id = body.conversationId, old = messages.get(id) ?? [];
      if (streamFailure === "accepted") {
        messages.set(id, [{id: String(Date.now()), role: "user", content: body.text, requestId: body.requestId, createdAt: new Date().toISOString()}, ...old]);
        await route.fulfill({contentType: "text/event-stream", body: [{requestId: body.requestId}, {chunk: "An interrupted response"}, {error: "Reply interrupted"}].map(event => `data: ${JSON.stringify(event)}\n\n`).join("")}); return;
      }
      const nextMessages = [{id: String(Date.now() + 1), role: "assistant", content: answer, requestId: body.requestId, model: "preview-model", createdAt: new Date().toISOString()}, {id: String(Date.now()), role: "user", content: body.text, requestId: body.requestId, createdAt: new Date().toISOString()}, ...old];
      if (persistReplies) messages.set(id, nextMessages); else queuedMessages.set(id, nextMessages);
      await route.fulfill({contentType: "text/event-stream", body: [{requestId: body.requestId}, {chunk: answer}, {done: true, model: "preview-model", inputTokens: 10, outputTokens: 20, latencyMs: 100}].map(event => `data: ${JSON.stringify(event)}\n\n`).join("")}); return;
    } else if (path.startsWith("ai/")) throw Error("Unexpected AI endpoint: " + path);
    await route.fulfill({json: data});
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const [name, path] of [["home", "/dashboard"], ["chat", `/dashboard/ai-assistant?conversation=${threadId}`]]) {
    await page.goto(`${origin}/en${path}`, {waitUntil: "networkidle"});
    await page.screenshot({path: `${output}/${before ? "before" : "after"}-${name}-desktop.png`, animations: "disabled"});
    if (before) {await page.setViewportSize({width: 390, height: 844}); await page.screenshot({path: `${output}/before-${name}-mobile.png`, animations: "disabled"}); await page.setViewportSize({width: 1440, height: 1000});}
  }
  if (!before) {
    await expect(page.getByRole("heading", {name: "A starting outline"})).toBeVisible();
    await expect(page.getByRole("link", {name: "Attention Is All You Need"})).toHaveAttribute("href", "https://arxiv.org/abs/1706.03762");
    await page.getByRole("button", {name: "Copy answer", exact: true}).click();
    expect(await page.evaluate(() => window.__copiedAnswer)).toBe(answer);
    const composer = page.getByRole("textbox", {name: "Your message"});
    await composer.fill("Keep this draft");
    await page.getByRole("button", {name: "New conversation", exact: true}).click();
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("heading", {name: "What would you like to work on?"})).toBeVisible();
    await page.getByRole("button", {name: "Help me outline a research paper", exact: true}).click();
    await expect(composer).toHaveValue("Help me outline a research paper");
    expect(streams).toBe(0); expect(conversations.length).toBe(1);
    await composer.fill("A new research question");
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect.poll(() => streams).toBe(1);
    await expect(page.getByRole("heading", {name: "A starting outline"})).toBeVisible();
    expect(conversations.length).toBe(2);
    await page.getByRole("button", {name: "Chat history", exact: true}).click();
    await page.getByRole("button", {name: /^Research outline/}).click();
    await expect(composer).toHaveValue("Keep this draft");
    streamFailure = true;
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect.poll(() => streams).toBe(2);
    await expect(composer).toHaveValue("Keep this draft");
    streamFailure = false;
    const closeToast = page.getByRole("button", {name: "Close toast", exact: true});
    if (await closeToast.count()) await closeToast.first().click();
    for (const width of [390, 320]) {
      await page.setViewportSize({width, height: 844});
      await expect(composer).toBeVisible();
      const box = await composer.boundingBox(); expect(box.y + box.height).toBeLessThan(844);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({path: output + "/after-chat-mobile-" + width + ".png", animations: "disabled"});
    }
    await page.setViewportSize({width: 1440, height: 1000});
    await page.goto(origin + "/so/dashboard/ai-assistant", {waitUntil: "networkidle"});
    await expect(page.getByRole("button", {name: "Taariikhda sheekaysiga", exact: true})).toBeVisible();
    await expect(page.getByRole("textbox", {name: "Farriintaada"})).toBeVisible();
    await page.goto(origin + "/en/dashboard", {waitUntil: "networkidle"});
    await expect(page.getByRole("heading", {name: "What are you working on?"})).toBeVisible();
    await expect(page.getByRole("link", {name: "Upload a source", exact: true})).toHaveAttribute("href", /library#upload-source$/);
    await page.setViewportSize({width: 390, height: 844});
    await page.screenshot({path: output + "/after-home-mobile.png", animations: "disabled"});
    role = "viewer";
    await page.reload({waitUntil: "networkidle"});
    await expect(page.getByRole("button", {name: /New document/})).toBeDisabled();
    await expect(page.getByRole("link", {name: "Open library", exact: true})).toBeVisible();
    expect(created).toBe(0);
    plan = "free";
    await page.goto(origin + "/en/dashboard/ai-assistant", {waitUntil: "networkidle"});
    await expect(page.getByRole("link", {name: "Choose your plan", exact: true})).toBeVisible();
    await expect(page.getByRole("textbox", {name: "Your message"})).toHaveCount(0);
    plan = "pro";
    await page.evaluate(() => sessionStorage.setItem("somverba:landing-draft:v1", "My saved landing idea"));
    await page.reload({waitUntil: "networkidle"});
    await expect(composer).toHaveValue("My saved landing idea");
    expect(streams).toBe(2);
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect.poll(() => streams).toBe(3);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("somverba:landing-draft:v1"))).toBe(null);
    await expect(page.getByRole("heading", {name: "A starting outline"})).toBeVisible();
    await page.getByRole("button", {name: "New conversation", exact: true}).click();
    await page.screenshot({path: output + "/after-chat-start-mobile.png", animations: "disabled"});
    await page.getByRole("button", {name: "Chat history", exact: true}).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.screenshot({path: output + "/after-chat-history-mobile.png", animations: "disabled"});
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", {name: "Chat history", exact: true})).toBeFocused();
    await page.goto(origin + "/en/dashboard/ai-assistant?conversation=" + threadId, {waitUntil: "networkidle"});
    await composer.fill("A draft that survives reload");
    await page.reload({waitUntil: "networkidle"});
    await expect(composer).toHaveValue("A draft that survives reload");
    await page.getByRole("button", {name: "New conversation", exact: true}).click();
    await expect(page).not.toHaveURL(/conversation=/);
    await composer.fill("A separate new chat draft");
    await page.reload({waitUntil: "networkidle"});
    await expect(composer).toHaveValue("A separate new chat draft");
    await page.getByRole("button", {name: "Chat history", exact: true}).click();
    await page.getByRole("button", {name: /^Research outline/}).click();
    await expect(page).toHaveURL(new RegExp("conversation=" + threadId));
    await expect(composer).toHaveValue("A draft that survives reload");
    await page.goBack();
    await expect(composer).toHaveValue("A separate new chat draft");
    await page.goForward();
    await expect(composer).toHaveValue("A draft that survives reload");
    const beforeComposition = streams;
    await composer.dispatchEvent("keydown", {key: "Enter", isComposing: true});
    expect(streams).toBe(beforeComposition);
    await expect(composer).toHaveValue("A draft that survives reload");
    await page.getByRole("button", {name: "New conversation", exact: true}).click();
    persistReplies = false;
    await composer.fill("Keep the completed answer visible while history catches up");
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect(page).toHaveURL(/conversation=/);
    await expect(page.getByRole("heading", {name: "A starting outline"})).toBeVisible();
    const reads = messageReads;
    await expect.poll(() => messageReads).toBeGreaterThan(reads + 2);
    await expect(page.getByRole("heading", {name: "A starting outline"})).toBeVisible();
    for (const [id, rows] of queuedMessages) messages.set(id, rows);
    queuedMessages.clear(); persistReplies = true;
    await expect.poll(() => messageReads).toBeGreaterThan(reads + 3);
    await expect(page.getByRole("heading", {name: "A starting outline"})).toHaveCount(1);
    streamFailure = "accepted";
    await composer.fill("A saved question whose reply is interrupted");
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect(page.getByText("An interrupted response", {exact: true})).toBeVisible();
    await expect(page.getByText("The reply was interrupted. Your message was saved. Ask a follow-up to continue.", {exact: true})).toBeVisible();
    await expect(composer).toHaveValue("");
    streamFailure = false;
    await page.setViewportSize({width: 320, height: 640});
    await page.goto(origin + "/so/dashboard/ai-assistant", {waitUntil: "networkidle"});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByRole("button", {name: "Taariikhda sheekaysiga", exact: true}).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", {name: "Taariikhda sheekaysiga", exact: true})).toBeFocused();
    await page.screenshot({path: output + "/review-somali-chat-320.png", animations: "disabled"});
    const savedDocs = [...docs]; docs.splice(0);
    await page.goto(origin + "/en/dashboard", {waitUntil: "networkidle"});
    await expect(page.getByText("Documents shared with this workspace will appear here.", {exact: true})).toBeVisible();
    await expect(page.getByRole("button", {name: /Create a document/})).toHaveCount(0);
    await page.screenshot({path: output + "/review-viewer-empty-mobile.png", animations: "disabled"});
    docs.push(...savedDocs);
    accountFailure = true;
    await page.goto(origin + "/en/dashboard/ai-assistant", {waitUntil: "networkidle"});
    await expect(page.getByText("Could not load your AI workspace. Please try again.", {exact: true})).toBeVisible({timeout: 15000});
    accountFailure = false;
    await page.getByRole("button", {name: "Try again", exact: true}).click();
    await expect(composer).toBeVisible();
    await page.getByRole("button", {name: "New conversation", exact: true}).click();
    streamFailure = true; delayStream = true;
    await composer.fill("First rejected question");
    await page.getByRole("button", {name: "Send", exact: true}).click();
    await expect.poll(() => typeof releaseStream).toBe("function");
    await composer.fill("My next question");
    releaseStream(); delayStream = false;
    await expect(composer).toHaveValue("First rejected question\n\nMy next question");
    streamFailure = false;
    conversations.push({id: paginatedId, title: "Long conversation", updatedAt: new Date().toISOString(), createdAt: new Date().toISOString()});
    messages.set(paginatedId, Array.from({length: 60}, (_, i) => ({id: String(60-i), role: "user", content: "History message " + (60-i), createdAt: new Date().toISOString()})));
    await page.setViewportSize({width: 1440, height: 1000});
    await page.goto(origin + "/en/dashboard/ai-assistant?conversation=" + paginatedId, {waitUntil: "networkidle"});
    const earlier = page.getByRole("button", {name: "Load earlier messages", exact: true});
    await earlier.scrollIntoViewIfNeeded();
    const anchor = page.getByText("History message 11", {exact: true});
    const previousY = (await anchor.boundingBox()).y;
    await earlier.click();
    await expect(page.getByText("History message 1", {exact: true})).toHaveCount(1);
    expect(Math.abs((await anchor.boundingBox()).y - previousY)).toBeLessThan(4);
    await page.getByRole("button", {name: "Chat history", exact: true}).click();
    const longRow = page.locator("li").filter({has: page.getByRole("button", {name: /^Long conversation/})});
    page.once("dialog", dialog => dialog.dismiss());
    await longRow.getByRole("button", {name: "Delete conversation", exact: true}).click();
    await expect(longRow).toHaveCount(1);
    page.once("dialog", dialog => dialog.accept());
    await longRow.getByRole("button", {name: "Delete conversation", exact: true}).click();
    await expect(page).not.toHaveURL(/conversation=/);
    await page.getByRole("button", {name: "Chat history", exact: true}).click();
    await expect(page.getByRole("button", {name: /^Long conversation/})).toHaveCount(0);
    expect(errors).toEqual([]);
  }
  console.log(before ? "Captured existing dashboard and chat with synthetic fixtures." : "Captured updated workspace.");
} finally {await browser?.close(); child.kill(); await new Promise(done => backend.close(done));}
