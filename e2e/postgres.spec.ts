import { test, expect, type Page } from "@playwright/test";

async function login(page: Page, index = 0) {
  // Better Auth groups IPv6 clients by /64, so vary the subnet, not its host.
  // This models separate clients without disabling the production limiter.
  const subnet = crypto.randomUUID().slice(0, 8).match(/.{4}/g)!.join(":");
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `2001:db8:${subnet}::1` });
  await page.goto("/postgres");
  await page.getByLabel("Email", { exact: true }).fill(`postgres-e2e-${index}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("Postgres-e2e-password-123!");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText(`Signed in as Student ${index}`)).toBeVisible();
}
async function create(page: Page, chapters = 5) {
  await login(page);
  await page.getByLabel("Title", { exact: true }).fill(`PostgreSQL ${crypto.randomUUID()}`);
  await page.getByLabel("University rules").fill("Follow the approved university chapter structure.");
  await page.getByRole("combobox", { name: "Chapters", exact: true }).selectOption(String(chapters));
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByLabel("Research context")).toBeVisible();
  // Recovery replay deliberately keeps the editor read-only during startup.
  // WebKit's fill rejects a non-editable div instead of waiting for readiness.
  await expect(page.locator(".sv-postgres-editor")).toHaveAttribute("contenteditable", "true");
  return page.url();
}
test("authentication rejects unauthenticated API reads and sign-out clears access", async ({ page }) => {
  expect((await page.request.get("/api/postgres/projects")).status()).toBe(401);
  await login(page);
  expect((await page.request.get("/api/postgres/projects")).status()).toBe(200);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  expect((await page.request.get("/api/postgres/projects")).status()).toBe(401);
});
for (const chapters of [5, 7]) test(`${chapters}-chapter PostgreSQL book preserves approved work and exports after real evidence`, async ({ page }) => {
  test.setTimeout(180000);
  await create(page, chapters);
  await page.getByLabel("Objective 1", { exact: true }).fill("Understand student preparation");
  await page.getByLabel("Question 1", { exact: true }).fill("How do students prepare?");
  await page.getByLabel("Methodology", { exact: true }).fill("Analyse genuine student interview reports");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await page.getByLabel("I reviewed the current plan content", { exact: true }).check();
  await page.getByRole("button", { name: "Confirm saved research plan", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Chapter 1 text", exact: true })).toBeVisible();
  await expect(page.getByLabel("I reviewed the current plan content", { exact: true })).not.toBeChecked();
  await page.getByLabel("Research report", { exact: true }).setInputFiles({ name: "interview-report.txt", mimeType: "text/plain", buffer: Buffer.from("Anonymised interview themes: students requested chapter feedback.") });
  await expect(page.getByRole("option", { name: "interview-report.txt" })).toHaveCount(1);
  await page.getByRole("combobox", { name: "Evidence report", exact: true }).selectOption({ label: "interview-report.txt" });
  await page.getByRole("textbox", { name: "Analysis notes", exact: true }).fill("The interviews show a need for feedback before progressing.");
  await page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true }).check();
  await page.getByRole("button", { name: "Record research evidence", exact: true }).click();
  const projectId = new URL(page.url()).searchParams.get("project")!;
  await expect.poll(async () => (await (await page.request.get(`/api/postgres/projects/${projectId}/defence`)).json()).evidence?.analysis).toContain("interviews");
  await expect(page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true })).not.toBeChecked();
  for (let position = 1; position <= chapters; position++) {
    await page.getByRole("textbox", { name: `Chapter ${position} text`, exact: true }).fill(`Reviewed content for chapter ${position}.`);
    await page.getByRole("button", { name: `Save chapter ${position}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Save chapter ${position}`, exact: true })).toBeDisabled();
    await expect.poll(async () => (await (await page.request.get(`/api/postgres/projects/${projectId}/defence`)).json()).chapters[position - 1].content).toContain(`chapter ${position}`);
    await page.getByLabel(`I reviewed saved chapter ${position}`, { exact: true }).check();
    await page.getByRole("button", { name: `Approve chapter ${position}`, exact: true }).click();
    await expect.poll(async () => (await (await page.request.get(`/api/postgres/projects/${projectId}/defence`)).json()).chapters[position - 1].approved_at).toBeTruthy();
    await expect(page.getByRole("button", { name: `Save chapter ${position}`, exact: true })).toBeDisabled();
  }
  await page.reload();
  await expect(page.getByRole("textbox", { name: `Chapter ${chapters} text`, exact: true })).toHaveValue(`Reviewed content for chapter ${chapters}.`);
  await expect(page.getByRole("textbox", { name: "Analysis notes", exact: true })).toHaveValue("The interviews show a need for feedback before progressing.");
  await expect(page.getByRole("combobox", { name: "Evidence report", exact: true }).locator("option:checked")).toHaveText("interview-report.txt");
  await expect(page.getByLabel("Recorded research evidence")).toContainText("The interviews show a need for feedback before progressing.");
  await expect(page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true })).not.toBeChecked();
  // Polling must not replace an analysis the student is still editing.
  await page.getByRole("textbox", { name: "Analysis notes", exact: true }).fill("An unfinished analysis edit");
  await page.waitForResponse(r => r.url().endsWith(`/projects/${projectId}/defence`) && r.request().method() === "GET");
  await expect(page.getByRole("textbox", { name: "Analysis notes", exact: true })).toHaveValue("An unfinished analysis edit");
  await expect(page.getByLabel("Recorded research evidence")).toContainText("The interviews show a need for feedback before progressing.");
  const project = await (await page.request.get(`/api/postgres/projects/${projectId}`)).json();
  const state = await (await page.request.get(`/api/postgres/projects/${projectId}/defence`)).json();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Prepare and download approved book", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("defence-book.txt");
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString("utf8")).toBe([project.title, ...state.chapters.map((chapter: { title: string }, i: number) =>
    `Chapter ${i + 1}: ${chapter.title}\n\nReviewed content for chapter ${i + 1}.`)].join("\n\n"));
  await expect(page.getByText("Every chapter is approved. Your book is ready.")).toBeVisible();
  await page.getByRole("textbox", { name: "Chapter 1 text", exact: true }).fill("An updated introduction.");
  await page.getByRole("button", { name: "Save chapter 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Prepare and download approved book", exact: true })).toBeDisabled();
});
for (const chapters of [5, 7]) test(`${chapters}-chapter draft survives refresh and navigation without browser recovery`, async ({ page }) => {
  const url = await create(page, chapters);
  await page.getByLabel("Research context").fill("Persist my student context");
  await page.getByLabel("Methodology").fill("Interviews and grounded coding");
  await page.getByRole("button", { name: "Add objective and question" }).click();
  for (let i = 1; i <= 2; i++) {
    await page.getByLabel(`Objective ${i}`, { exact: true }).fill(`Objective ${i}`);
    await page.getByLabel(`Question ${i}`, { exact: true }).fill(`Question ${i}?`);
  }
  await page.getByLabel(`Chapter ${chapters}`, { exact: true }).fill("Conclusions");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("proposal-draft:")) localStorage.removeItem(key); });
  await page.reload();
  await expect(page.getByLabel("Research context")).toHaveValue("Persist my student context");
  await expect(page.getByLabel("Objective 2", { exact: true })).toHaveValue("Objective 2");
  await expect(page.getByLabel("Question 2", { exact: true })).toHaveValue("Question 2?");
  await expect(page.getByLabel(`Chapter ${chapters}`, { exact: true })).toHaveValue("Conclusions");
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.goto(url);
  await expect(page.getByLabel("Methodology")).toHaveValue("Interviews and grounded coding");
});
test("chapter recovery survives navigation, refresh and a failed save without crossing tabs", async ({ page, context }) => {
  const url = await create(page);
  await page.getByLabel("Objective 1", { exact: true }).fill("Objective");
  await page.getByLabel("Question 1", { exact: true }).fill("Question?");
  await page.getByLabel("Methodology", { exact: true }).fill("Interviews");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await page.getByLabel("I reviewed the current plan content", { exact: true }).check();
  await page.getByRole("button", { name: "Confirm saved research plan", exact: true }).click();
  const chapter = page.getByRole("textbox", { name: "Chapter 1 text", exact: true });
  await chapter.fill("Unsaved chapter – résumé");
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.goto(url);
  await expect(chapter).toHaveValue("Unsaved chapter – résumé");
  page.on("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(chapter).toHaveValue("Unsaved chapter – résumé");
  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByRole("textbox", { name: "Chapter 1 text", exact: true })).toHaveValue("");
  await other.close();
  await page.route("**/chapter", route => route.abort());
  await page.getByRole("button", { name: "Save chapter 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save chapter 1", exact: true })).toBeEnabled();
  await page.reload();
  await expect(chapter).toHaveValue("Unsaved chapter – résumé");
  await page.unroute("**/chapter");
  await page.getByRole("button", { name: "Save chapter 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save chapter 1", exact: true })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith("defence-chapter:")))).toEqual([]);
  await page.reload();
  await expect(chapter).toHaveValue("Unsaved chapter – résumé");
  await expect(page.getByRole("button", { name: "Save chapter 1", exact: true })).toBeDisabled();

  // Storage failures must be visible and navigation must allow cancellation.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("defence-chapter:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
      original.call(this, key, value);
    };
  });
  await chapter.fill("Keep this quota-blocked edit");
  await expect(page.getByText("Chapter recovery storage is unavailable. Save or copy your chapter before leaving this page.")).toBeVisible();
  page.removeAllListeners("dialog");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await expect(chapter).toHaveValue("Keep this quota-blocked edit");
  await page.getByRole("button", { name: "Save chapter 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save chapter 1", exact: true })).toBeDisabled();
});

async function confirmedBook(page: Page) {
  const url = await create(page);
  await page.getByLabel("Objective 1", { exact: true }).fill("Objective");
  await page.getByLabel("Question 1", { exact: true }).fill("Question?");
  await page.getByLabel("Methodology", { exact: true }).fill("Interviews");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await page.getByLabel("I reviewed the current plan content", { exact: true }).check();
  await page.getByRole("button", { name: "Confirm saved research plan", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Chapter 1 text", exact: true })).toBeVisible();
  const id = new URL(url).searchParams.get("project")!;
  const title = (await (await page.request.get(`/api/postgres/projects/${id}`)).json()).title as string;
  await page.getByLabel("Research report", { exact: true }).setInputFiles({ name: "Review.txt", mimeType: "text/plain", buffer: Buffer.from("Genuine observations – résumé\n<script>literal text</script>") });
  await expect(page.getByRole("option", { name: "Review.txt" })).toHaveCount(1);
  return { url, id, title };
}

for (const kind of ["chapter", "evidence"] as const) test(`late ${kind} save cannot delete newer recovery after navigation`, async ({ page }) => {
  const p = await confirmedBook(page);
  const field = page.getByRole("textbox", { name: kind === "chapter" ? "Chapter 1 text" : "Analysis notes", exact: true });
  if (kind === "evidence") await page.getByRole("combobox", { name: "Evidence report", exact: true }).selectOption({ label: "Review.txt" });
  await field.fill("First version");
  if (kind === "evidence") await page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true }).check();
  let release!: () => void, committed!: () => void;
  const hold = new Promise<void>(r => { release = r; });
  const saved = new Promise<void>(r => { committed = r; });
  await page.route(`**/${kind}`, async route => {
    const response = await route.fetch(); committed(); await hold; await route.fulfill({ response });
  });
  await page.getByRole("button", { name: kind === "chapter" ? "Save chapter 1" : "Record research evidence", exact: true }).click();
  await saved;
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.getByRole("button", { name: p.title, exact: true }).click();
  await field.fill("Newer unsaved version");
  const response = page.waitForResponse(r => r.url().endsWith(`/${kind}`) && r.request().method() === "POST");
  release(); await response;
  // Wait through invalidation and a subsequent poll before checking old-save cleanup.
  for (let i = 0; i < 2; i++) await page.waitForResponse(r => r.url().endsWith(`/${p.id}/defence`) && r.request().method() === "GET");
  expect(await page.evaluate(prefix => Object.entries(sessionStorage).some(([key, value]) => key.startsWith(prefix) && value.includes("Newer unsaved version")), `defence-${kind}:`)).toBe(true);
  page.on("dialog", d => d.accept());
  await page.reload();
  await expect(field).toHaveValue("Newer unsaved version");
});

test("evidence edits recover from navigation and failed saves, with quota protection", async ({ page }) => {
  const p = await confirmedBook(page);
  const field = page.getByRole("textbox", { name: "Analysis notes", exact: true });
  await page.getByRole("combobox", { name: "Evidence report", exact: true }).selectOption({ label: "Review.txt" });
  await field.fill("Unfinished research analysis");
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.getByRole("button", { name: p.title, exact: true }).click();
  await expect(field).toHaveValue("Unfinished research analysis");
  await expect(page.getByRole("combobox", { name: "Evidence report", exact: true }).locator("option:checked")).toHaveText("Review.txt");
  await page.route("**/evidence", route => route.abort());
  await page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true }).check();
  const failed = page.waitForEvent("requestfailed", r => r.url().endsWith("/evidence"));
  await page.getByRole("button", { name: "Record research evidence", exact: true }).click(); await failed;
  page.on("dialog", d => d.accept());
  await page.reload();
  await expect(field).toHaveValue("Unfinished research analysis");
  await expect(page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true })).not.toBeChecked();
  await page.unroute("**/evidence");
  await page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true }).check();
  await page.getByRole("button", { name: "Record research evidence", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith("defence-evidence:")))).toEqual([]);
  await page.reload();
  await expect(field).toHaveValue("Unfinished research analysis");
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("defence-evidence:")) throw new DOMException("Quota", "QuotaExceededError");
      original.call(this, key, value);
    };
  });
  await field.fill("Quota-blocked analysis");
  await expect(page.getByText("Evidence recovery storage is unavailable. Record or copy your analysis before leaving this page.")).toBeVisible();
  page.removeAllListeners("dialog"); page.once("dialog", d => d.dismiss());
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await expect(field).toHaveValue("Quota-blocked analysis");
});

for (const kind of ["chapter", "evidence"] as const) test(`${kind} save clears older recovery after storage quota failure`, async ({ page }) => {
  const p = await confirmedBook(page);
  const prefix = `defence-${kind}:`;
  const field = page.getByRole("textbox", { name: kind === "chapter" ? "Chapter 1 text" : "Analysis notes", exact: true });
  if (kind === "evidence") await page.getByRole("combobox", { name: "Evidence report", exact: true }).selectOption({ label: "Review.txt" });
  await field.fill("Older locally stored draft");
  expect(await page.evaluate(prefix => Object.entries(sessionStorage).some(([key, value]) => key.startsWith(prefix) && value.includes("Older locally stored draft")), prefix)).toBe(true);
  await page.evaluate(prefix => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith(prefix)) throw new DOMException("Quota", "QuotaExceededError");
      original.call(this, key, value);
    };
  }, prefix);
  await field.fill("Newer successfully saved draft");
  await expect(page.getByText(kind === "chapter"
    ? "Chapter recovery storage is unavailable. Save or copy your chapter before leaving this page."
    : "Evidence recovery storage is unavailable. Record or copy your analysis before leaving this page.")).toBeVisible();
  if (kind === "evidence") await page.getByLabel("I confirm this evidence is genuine and accurately described", { exact: true }).check();
  await page.getByRole("button", { name: kind === "chapter" ? "Save chapter 1" : "Record research evidence", exact: true }).click();
  await expect.poll(async () => {
    const state = await (await page.request.get(`/api/postgres/projects/${p.id}/defence`)).json();
    return kind === "chapter" ? state.chapters[0].content : state.evidence?.analysis;
  }).toBe("Newer successfully saved draft");
  await expect.poll(() => page.evaluate(prefix => Object.keys(sessionStorage).filter(key => key.startsWith(prefix)), prefix)).toEqual([]);
  await page.reload();
  await expect(field).toHaveValue("Newer successfully saved draft");
  await expect(page.getByText(/The book changed while you were editing/)).toHaveCount(0);
});

test("research reports can be viewed and downloaded as literal UTF-8 text", async ({ page }) => {
  await confirmedBook(page);
  await page.getByRole("button", { name: "View report: Review.txt", exact: true }).click();
  const content = "Genuine observations – résumé\n<script>literal text</script>";
  await expect(page.getByLabel("Research report contents", { exact: true })).toHaveText(content);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download research report", exact: true }).click();
  const stream = await (await download).createReadStream(); const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString("utf8")).toBe(content);
});

test("two tabs synchronize and changed content requires renewed review", async ({ page, context }) => {
  const url = await create(page);
  const other = await context.newPage(); await other.goto(url);
  await other.getByLabel("I reviewed the current plan content").check();
  await page.getByLabel("Research context").fill("Other tab's update");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await expect(other.getByLabel("Research context")).toHaveValue("Other tab's update");
  await expect(other.getByLabel("I reviewed the current plan content")).not.toBeChecked();
  // A remote reversion must not resurrect the review token for the old value.
  await page.getByLabel("Research context").fill("");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await expect(other.getByLabel("Research context")).toHaveValue("");
  await expect(other.getByLabel("I reviewed the current plan content")).not.toBeChecked();
  await other.getByLabel("I reviewed the current plan content").check();
  await other.getByLabel("Methodology").fill("Changed locally");
  await expect(other.getByLabel("I reviewed the current plan content")).not.toBeChecked();
  await other.getByLabel("Methodology").fill("");
  await expect(other.getByLabel("I reviewed the current plan content")).not.toBeChecked();
  await other.close();
});

test("duplicated tabs isolate pending collaboration identities", async ({ page, context }) => {
  const url = await create(page);
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  await context.route("**/steps**", route => route.abort());
  await page.locator(".sv-postgres-editor").fill("Original");
  const originalPointer = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith("postgres-editor:"))!));
  // Popup inheritance differs by engine. Reproduce the browser's Duplicate Tab
  // state explicitly before hydration, rather than depending on window.open.
  await context.addInitScript(pointer => {
    const base = pointer!.slice(0, pointer!.lastIndexOf(":"));
    sessionStorage.setItem(base, pointer!);
    Object.defineProperty(window, "initialEditorPointer", { value: sessionStorage.getItem(base) });
  }, originalPointer);
  const popupPromise = page.waitForEvent("popup");
  await page.evaluate(url => { window.open(url, "_blank"); }, url);
  const other = await popupPromise;
  await expect(other.locator(".sv-postgres-editor")).toHaveAttribute("contenteditable", "true");
  expect(await other.evaluate(() => (window as unknown as { initialEditorPointer: string }).initialEditorPointer)).toBe(originalPointer);
  await other.locator(".sv-postgres-editor").fill("Duplicate");
  const clients = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("postgres-editor:")).map(k => JSON.parse(localStorage.getItem(k)!).clientId));
  expect(clients).toHaveLength(2);
  expect(new Set(clients).size).toBe(2);
  await context.unroute("**/steps**");
  for (const tab of [page, other]) {
    await expect(tab.locator(".sv-postgres-editor")).toContainText("Original");
    await expect(tab.locator(".sv-postgres-editor")).toContainText("Duplicate");
    await expect(tab.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  }
  await other.close();
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toContainText("Original");
  await expect(page.locator(".sv-postgres-editor")).toContainText("Duplicate");
});

test("closed-tab shared notes recovery can be resumed and saved", async ({ page, context }) => {
  const url = await create(page);
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  await page.route("**/steps**", route => route.abort());
  await page.locator(".sv-postgres-editor").fill("Recover my closed notes");
  await page.close();
  const other = await context.newPage(); await other.goto(url);
  await expect(other.locator(".sv-postgres-editor")).toBeVisible();
  await other.getByText(/Shared notes recovery copies/).click();
  await other.getByRole("button", { name: "Open shared notes recovery", exact: true }).click();
  await expect(other.locator(".sv-postgres-editor")).toHaveText("Recover my closed notes");
  await expect(other.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await other.reload();
  await expect(other.locator(".sv-postgres-editor")).toHaveText("Recover my closed notes");
  await other.close();
});

test("a recovery copy cannot be replayed while another tab owns it", async ({ page, context }) => {
  const url = await create(page);
  await page.route("**/steps**", route => route.abort());
  await page.locator(".sv-postgres-editor").fill("Owned pending notes");
  const other = await context.newPage(); await other.goto(url);
  await expect(other.locator(".sv-postgres-editor")).toBeVisible();
  await other.getByText(/Shared notes recovery copies/).click();
  await other.getByRole("button", { name: "Open shared notes recovery", exact: true }).click();
  await expect(other.getByText("That recovery copy is open in another tab. Close it there; this page will resume it when available.")).toBeVisible();
  await page.close();
  // The explicit request resumes automatically once the old document releases
  // its lock; the user need not time a second click against browser cleanup.
  await expect(other.locator(".sv-postgres-editor")).toHaveText("Owned pending notes");
  await expect(other.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await other.close();
});

test("storage failure cannot discard current notes through recovery switching", async ({ page }) => {
  await create(page);
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  await page.route("**/steps**", route => route.abort());
  await page.evaluate(() => {
    const base = Object.keys(sessionStorage).find(k => k.startsWith("postgres-editor:"))!;
    localStorage.setItem(`${base}:abandoned`, JSON.stringify({ clientId: crypto.randomUUID(), version: 0,
      content: { type: "doc", content: [{ type: "paragraph" }] }, steps: [] }));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("postgres-editor:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await page.locator(".sv-postgres-editor").fill("Only in memory notes");
  await expect(page.getByText("Browser storage is full or unavailable. Keep this tab open until shared notes are saved.")).toBeVisible();
  await page.getByText(/Shared notes recovery copies/).click();
  await expect(page.getByRole("button", { name: "Open shared notes recovery", exact: true })).toBeDisabled();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export current notes recovery" }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks = []; for await (const chunk of stream!) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString()).toContain("Only in memory notes");
  await page.unroute("**/steps**");
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toHaveText("Only in memory notes");
});

test("long offline recovery survives refresh and saves all 5001 steps", async ({ page }) => {
  test.setTimeout(120000);
  await create(page);
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  await page.evaluate(() => {
    const base = Object.keys(sessionStorage).find(k => k.startsWith("postgres-editor:"))!;
    // Seed a separate abandoned session so the live editor cannot clean up its
    // own acknowledged slot while this fixture is being installed.
    const key = `${base}:${crypto.randomUUID()}`;
    sessionStorage.setItem(base, key);
    localStorage.setItem(key, JSON.stringify({ clientId: crypto.randomUUID(), version: 0,
      content: { type: "doc", content: [{ type: "paragraph" }] },
      steps: Array.from({ length: 5001 }, (_, i) => ({ stepType: "replace", from: i + 1, to: i + 1,
        slice: { content: [{ type: "text", text: "a" }] } })) }));
  });
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toHaveText("a".repeat(5001), { timeout: 45000 });
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.", { timeout: 60000 });
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toHaveText("a".repeat(5001), { timeout: 45000 });
});

for (const status of [400, 413]) test(`rejected ${status} editor batch pauses and corrected notes can be saved`, async ({ page }) => {
  await create(page);
  const payloads: string[] = [];
  await page.route("**/steps**", async route => {
    if (route.request().method() !== "POST") return route.continue();
    payloads.push(route.request().postData()!);
    await route.fulfill({ status, json: { error: "Rejected test batch" } });
  });
  await page.locator(".sv-postgres-editor").fill("Rejected original content");
  await expect(page.getByRole("button", { name: "Retry corrected notes" })).toBeVisible();
  await page.locator(".sv-postgres-editor").fill("Corrected small content");
  await page.waitForTimeout(1600);
  expect(payloads).toHaveLength(1);
  await page.unroute("**/steps**");
  await page.getByRole("button", { name: "Retry corrected notes" }).click();
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toHaveText("Corrected small content");
});

test("a real oversized request can be corrected without losing formatting", async ({ page }) => {
  const url = await create(page);
  const id = new URL(url).searchParams.get("project")!;
  const endpoint = `/api/postgres/projects/${id}`;
  await page.locator(".sv-postgres-editor").fill("hello world");
  await expect.poll(async () => {
    const snapshot = await (await page.request.get(`${endpoint}/document`)).json();
    return snapshot.content.content?.[0]?.content?.[0]?.text;
  }).toBe("hello world");
  const snapshot = await (await page.request.get(`${endpoint}/document`)).json();
  const session = await (await page.request.get("/api/postgres/auth/get-session")).json();
  await page.evaluate(({ id, userId, snapshot }) => {
    const base = `postgres-editor:v1:${userId}:${id}`;
    const key = `${base}:${crypto.randomUUID()}`;
    localStorage.setItem(key, JSON.stringify({ ...snapshot, clientId: crypto.randomUUID(), steps: [
      { stepType: "replace", from: 12, to: 12, slice: { content: [{ type: "text", text: "x".repeat(2_000_100) }] } },
      { stepType: "addMark", from: 1, to: 6, mark: { type: "bold" } },
      { stepType: "replace", from: 12, to: 2_000_112 },
    ] }));
    sessionStorage.setItem(base, key);
  }, { id, userId: session.user.id, snapshot });
  const rejected = page.waitForResponse(response => response.url().endsWith("/steps") && response.status() === 413);
  await page.reload();
  await rejected;
  await expect(page.locator(".sv-postgres-editor strong")).toHaveText("hello");
  await page.getByRole("button", { name: "Retry corrected notes" }).click();
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await expect.poll(async () => {
    const saved = await (await page.request.get(`${endpoint}/document`)).json();
    return saved.content.content[0].content[0].marks;
  }).toEqual([{ type: "bold" }]);
  await page.reload();
  await expect(page.locator(".sv-postgres-editor")).toHaveText("hello world");
  await expect(page.locator(".sv-postgres-editor strong")).toHaveText("hello");
});

test("corrected retry preserves a collaborator edit committed before its rebase", async ({ page, browser }) => {
  const url = await create(page);
  const editor = page.locator(".sv-postgres-editor");
  await editor.fill("hello world");
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await page.getByLabel("Collaborator email").fill("postgres-e2e-1@example.test");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByText("Shared with collaborator.")).toBeVisible();
  const otherContext = await browser.newContext({ baseURL: "http://localhost:3200" });
  try {
    const other = await otherContext.newPage(); await login(other, 1);
    const id = new URL(url).searchParams.get("project")!;
    const endpoint = `/api/postgres/projects/${id}`;
    const snapshot = await (await other.request.get(`${endpoint}/document`)).json();
    let reject = true;
    await page.route("**/steps**", route => route.request().method() === "GET"
      ? route.fulfill({ json: { version: snapshot.version, steps: [], clientIds: [] } })
      : reject ? route.fulfill({ status: 413, json: { error: "Rejected test batch" } }) : route.continue());
    await editor.evaluate(element => {
      element.focus(); const range = document.createRange(); range.selectNodeContents(element); range.collapse(false);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await page.keyboard.type("!");
    await expect(page.getByRole("button", { name: "Retry corrected notes" })).toBeVisible();
    const remote = await other.request.post(`${endpoint}/steps`, {
      headers: { origin: "http://localhost:3200" }, data: {
        version: snapshot.version, clientId: crypto.randomUUID(), requestId: crypto.randomUUID(),
        steps: [{ stepType: "replace", from: 7, to: 7, slice: { content: [{ type: "text", text: "REMOTE " }] } }],
      },
    });
    expect(remote.ok()).toBe(true);
    reject = false;
    const conflict = page.waitForResponse(response => response.url().endsWith("/steps") && response.status() === 409);
    await page.getByRole("button", { name: "Retry corrected notes" }).click();
    await conflict;
    await page.unroute("**/steps**");
    await expect(editor).toContainText("hello REMOTE world!");
    await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
    await page.reload();
    await expect(page.locator(".sv-postgres-editor")).toHaveText("hello REMOTE world!");
  } finally { await otherContext.close(); }
});

test("denied editor writes stop retrying and remain read-only across polling", async ({ page }) => {
  await create(page);
  let attempts = 0;
  await page.route("**/steps**", async route => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await route.fulfill({ status: 403, json: { error: "Editing permission was revoked" } });
  });
  await page.locator(".sv-postgres-editor").fill("Keep denied edits");
  await expect(page.locator(".sv-postgres-editor")).toHaveAttribute("contenteditable", "false");
  await page.waitForTimeout(2500);
  expect(attempts).toBe(1);
  await expect(page.locator(".sv-postgres-editor")).toHaveAttribute("contenteditable", "false");
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("postgres-editor:")).map(k => localStorage.getItem(k)).join(""))).toContain("Keep denied edits");
});
test("offline draft and editor changes reconnect without losing edits", async ({ page, context }) => {
  await create(page);
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  await context.setOffline(true);
  await page.getByLabel("Research context").fill("Offline proposal");
  await page.locator(".sv-postgres-editor").fill("Offline shared notes");
  await page.waitForTimeout(1200);
  await context.setOffline(false);
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await page.reload();
  await expect(page.getByLabel("Research context")).toHaveValue("Offline proposal");
  await expect(page.locator(".sv-postgres-editor")).toContainText("Offline shared notes");
});
test("collaborators merge simultaneous edits and show remote caret labels", async ({ page, browser }) => {
  const url = await create(page);
  await page.getByLabel("Collaborator email").fill("postgres-e2e-1@example.test");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByText("Shared with collaborator.")).toBeVisible();
  const otherContext = await browser.newContext({ baseURL: "http://localhost:3200" });
  try {
    const other = await otherContext.newPage(); await login(other, 1); await other.goto(url);
    const a = page.locator(".sv-postgres-editor"), b = other.locator(".sv-postgres-editor");
    await expect(b).toHaveAttribute("contenteditable", "true");
    await a.click(); await page.keyboard.type("Alice ");
    await b.click(); await other.keyboard.type("Bob ");
    await expect(a).toContainText("Bob"); await expect(b).toContainText("Alice");
    await expect(a.getByText("Student 1", { exact: true })).toBeVisible();
    await page.reload(); await expect(page.locator(".sv-postgres-editor")).toContainText("Alice");
    await expect(page.locator(".sv-postgres-editor")).toContainText("Bob");
  } finally { await otherContext.close(); }
});

test("an abandoned recovery copy can be opened without deleting its source", async ({ page }) => {
  const url = await create(page);
  await page.getByLabel("Research context").fill("Server draft");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  const id = new URL(url).searchParams.get("project");
  const session = await (await page.request.get("/api/postgres/auth/get-session")).json();
  const project = await (await page.request.get(`/api/postgres/projects/${id}`)).json();
  const key = `proposal-draft:v1:${session.user.id}:${id}:session:abandoned`;
  await page.evaluate(({ key, draft }) => localStorage.setItem(key, JSON.stringify(draft)),
    { key, draft: { ...project.draft, value: { ...project.draft.value, context: "Recovered student edits" } } });
  await page.reload();
  await page.getByText(/Other browser recovery copies/).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Open recovery", exact: true }).click();
  await expect(page.getByLabel("Research context")).toHaveValue("Recovered student edits");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toContain("Recovered student edits");
});

test("editor recovery survives a lost acknowledgement without duplicating text", async ({ page }) => {
  const url = await create(page);
  const id = new URL(url).searchParams.get("project");
  await expect(page.locator(".sv-postgres-editor")).toBeVisible();
  let dropped!: () => void;
  const acknowledgementDropped = new Promise<void>(resolve => { dropped = resolve; });
  await page.route("**/steps**", async route => {
    const write = route.request().method() === "POST";
    if (write) await route.fetch();
    await route.abort();
    if (write) dropped();
  });
  await page.locator(".sv-postgres-editor").fill("Exactly once");
  await expect.poll(async () => {
    const response = await page.request.get(`/api/postgres/projects/${id}/document`);
    return JSON.stringify((await response.json()).content);
  }).toContain("Exactly once");
  // The DB commit can be visible before the route has finished dropping its response.
  await acknowledgementDropped;
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  await expect(page.locator(".sv-postgres-editor")).toHaveText("Exactly once");
});

test("storage quota warning retains edits until server save succeeds", async ({ page }) => {
  await create(page);
  await page.route("**/api/postgres/projects/*/draft", route => route.abort());
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("proposal-draft:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await page.getByLabel("Research context").fill("Keep my quota-limited draft");
  await expect(page.getByTestId("draft-status")).toContainText("Browser recovery is unavailable");
  await page.route(/\/api\/postgres\/projects\/[^/?]+$/, route => route.abort());
  await expect(page.getByText("Connection interrupted. Keep this page open to preserve unsaved edits.")).toBeVisible();
  await expect(page.getByLabel("Research context")).toHaveValue("Keep my quota-limited draft");
  await page.unroute(/\/api\/postgres\/projects\/[^/?]+$/);
  await page.unroute("**/api/postgres/projects/*/draft");
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved to project.");
  await page.reload();
  await expect(page.getByLabel("Research context")).toHaveValue("Keep my quota-limited draft");
});
