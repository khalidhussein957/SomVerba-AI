import {newClientContext} from './postgres-fixtures';
import {recordPageErrors} from './page-errors';
import { test, expect, type Page } from "./postgres-fixtures";

async function editorText(page:Page){
  return page.locator('.sv-postgres-editor').evaluate(element=>{
    const content=element.cloneNode(true) as HTMLElement;
    content.querySelectorAll('.ProseMirror-widget').forEach(widget=>widget.remove());
    return content.textContent;
  });
}

test('main dashboard uses PostgreSQL authentication and preserves navigation with the PostgreSQL backend',async({page,browserName})=>{
  const errors=recordPageErrors(page,browserName);
  let grammarRequests=0;
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/postgres/editor/ai.grammar.check')grammarRequests++;});
  const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
  await page.context().setExtraHTTPHeaders({'x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`});
  await page.goto('/dashboard');await expect(page).toHaveURL(/\/auth\/sign-in/);
  await page.getByLabel('Email address',{exact:true}).fill('postgres-e2e-0@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Postgres-e2e-password-123!');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'What are you working on?',exact:true})).toBeVisible();
  for(const [path,heading] of [['/dashboard/inbox','Inbox'],['/dashboard/settings','Your account'],['/dashboard/organization','Universities, schools & institutions']]){
    const destination=await page.context().newPage();const destinationErrors=recordPageErrors(destination,browserName);try{await destination.goto(path);await expect(destination.getByRole('heading',{name:heading,exact:true})).toBeVisible();expect(destinationErrors.unexpected()).toEqual([]);}finally{await destination.close();}
  }
  await page.getByRole('button',{name:'New document',exact:true}).click();
  await expect(page).toHaveURL(/\/dashboard\/documents\//);
  const editor=page.locator('.sv-postgres-editor');await expect(editor).toHaveAttribute('contenteditable','true');
  // Persistence is tested independently of optional, metered grammar actions.
  const suggestions=page.getByRole('button',{name:'Hide suggestions',exact:true});
  if(await suggestions.isVisible())await suggestions.click();
  await editor.fill('Main editor persists through PostgreSQL.');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await errors.reload();await expect(editor).toContainText('Main editor persists through PostgreSQL.');
  await expect.poll(errors.unexpected).toEqual([]);
  expect(grammarRequests).toBe(0);
});

test('PostgreSQL teams share documents and research, then revoke inherited access',async({page,browser})=>{
  await login(page);await page.goto('/postgres/teams');
  const name=`Team ${crypto.randomUUID()}`;
  await page.getByLabel('Team name',{exact:true}).fill(name);
  await page.getByRole('button',{name:'Create team',exact:true}).click();
  const selected=page.getByRole('region',{name:'Selected workspace'});
  await expect(selected.getByRole('heading',{name,exact:true})).toBeVisible();
  await selected.getByLabel('Invite email').fill('postgres-e2e-1@example.test');
  await selected.getByLabel('Invitation role').selectOption('viewer');
  await selected.getByRole('button',{name:'Invite member',exact:true}).click();
  await expect(selected.getByRole('status')).toHaveText('Workspace updated.');
  await selected.getByLabel('Source title',{exact:true}).fill('Workspace research reference');
  await selected.getByLabel('DOI (optional)',{exact:true}).fill('10.1234/team-reference');
  await selected.getByRole('button',{name:'Add reference',exact:true}).click();
  await expect(selected.getByText('Source saved.',{exact:true})).toBeVisible();
  const otherContext=await newClientContext(browser);
  try {
    const other=await otherContext.newPage();await login(other,1);await other.goto('/postgres/teams');
    const invitation=other.getByRole('region',{name:'Workspace invitations'}).locator('div').filter({hasText:name});
    await invitation.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await other.getByRole('button',{name:`${name} (viewer)`,exact:true}).click();
    const remote=other.getByRole('region',{name:'Selected workspace'});
    await expect(remote.getByText('Workspace research reference',{exact:true})).toBeVisible();
    await expect(remote.getByRole('button',{name:'Add reference',exact:true})).toHaveCount(0);
    await selected.getByLabel('Document title',{exact:true}).fill('Team shared document');
    await selected.getByRole('button',{name:'Create workspace document',exact:true}).click();
    await expect(page.locator('.sv-postgres-editor')).toHaveAttribute('contenteditable','true');
    await page.locator('.sv-postgres-editor').fill('Team notes persist.');
    await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
    const documentUrl=page.url();
    await other.goto(documentUrl);
    // Presence labels are view decorations, not saved document content.
    await expect.poll(()=>other.locator('.sv-postgres-editor').evaluate(element=>{
      const content=element.cloneNode(true) as HTMLElement;
      content.querySelectorAll('.ProseMirror-widget').forEach(widget=>widget.remove());
      return content.textContent;
    })).toBe('Team notes persist.');
    await expect(other.locator('.sv-postgres-editor')).toHaveAttribute('contenteditable','false');
    await page.goto('/postgres/teams');await page.getByRole('button',{name:`${name} (admin)`,exact:true}).click();
    await selected.locator('li').filter({hasText:'postgres-e2e-1@example.test'}).getByRole('button',{name:'Remove member',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
    // Comments and history can report revocation in the same polling cycle.
    await expect(other.getByRole('alert').filter({hasText:'Document not found'}).first()).toBeVisible();
    const documentId=new URL(documentUrl).pathname.split('/').pop();
    await expect.poll(async()=>(await other.request.get(`/api/postgres/documents/${documentId}`)).status()).toBe(404);
    await other.goto('/postgres/teams');await expect(other.getByRole('button',{name:`${name} (viewer)`,exact:true})).toHaveCount(0);
  } finally {await otherContext.close();}
});

async function login(page: Page, index = 0) {
  // Better Auth groups IPv6 clients by /64, so vary the subnet, not its host.
  // This models separate clients without disabling the production limiter.
  const subnet = crypto.randomUUID().slice(0, 8).match(/.{4}/g)!.join(":");
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1` });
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

test("dashboard PostgreSQL documents authenticate, collaborate, and resume independently", async ({ page,browser }) => {
  const subnet = crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(":");
  await page.context().setExtraHTTPHeaders({"x-forwarded-for":`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`});
  await page.goto("/dashboard/postgres-documents");
  expect((await page.request.get("/api/postgres/documents")).status()).toBe(401);
  await page.getByLabel("Email",{exact:true}).fill("postgres-e2e-0@example.test");
  await page.getByLabel("Password",{exact:true}).fill("Postgres-e2e-password-123!");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await expect(page.getByText("Signed in as Student 0")).toBeVisible();
  await page.getByLabel("Document title",{exact:true}).fill(`Standalone ${crypto.randomUUID()}`);
  await page.getByRole("button",{name:"Create document",exact:true}).click();
  const editor = page.locator(".sv-postgres-editor");
  await expect(editor).toHaveAttribute("contenteditable","true");
  await editor.fill("Standalone content survives refresh.");
  await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
  const url = page.url();
  await page.getByLabel("Collaborator email").fill("postgres-e2e-1@example.test");
  await page.getByRole("button",{name:"Share document",exact:true}).click();
  await expect(page.getByText("Document shared.",{exact:true})).toBeVisible();
  const otherContext = await newClientContext(browser);
  try {
    const other = await otherContext.newPage();
    await login(other,1);
    await other.goto(url);
    const remote = other.locator(".sv-postgres-editor");
    await expect(remote).toHaveAttribute("contenteditable","true");
    await expect(remote).toContainText("Standalone content survives refresh.");
    await remote.fill("Collaborator changed this standalone document.");
    await expect(other.getByTestId("editor-status")).toHaveText("Shared notes saved.");
    await expect(editor).toContainText("Collaborator changed this standalone document.");
    await page.reload();
    await expect(editor).toContainText("Collaborator changed this standalone document.");
    await expect(editor).toHaveAttribute("contenteditable","true");
    await page.route("**/steps",route => route.abort());
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (key.startsWith("postgres-editor:")) throw new DOMException("Quota exceeded","QuotaExceededError");
        return original.call(this,key,value);
      };
    });
    await editor.fill("Keep these unsaved standalone edits.");
    await expect(page.locator('[data-editor-recovery-failed="true"]')).toBeVisible();
    await page.getByRole("button",{name:"All documents",exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Cancel", exact: true}).click();
    await expect.poll(()=>editorText(page)).toContain("Keep these unsaved standalone edits.");
    await page.unroute("**/steps");
    await expect(page.getByTestId("editor-status")).toHaveText("Shared notes saved.");
    await expect(page.locator('[data-editor-recovery-failed="true"]')).toHaveCount(0);
    await page.getByRole("button",{name:"All documents",exact:true}).click();
    await expect(page.getByLabel("Document title",{exact:true})).toBeVisible();
    await page.goto(url);
    await expect.poll(()=>editorText(page)).toContain("Keep these unsaved standalone edits.");
    await page.getByRole("button",{name:"Sign out",exact:true}).click();
    await expect(page.getByLabel("Password",{exact:true})).toBeVisible();
    expect((await page.request.get("/api/postgres/documents")).status()).toBe(401);
  } finally { await otherContext.close(); }
});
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
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", {name: "Cancel", exact: true}).click();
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
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", {name: "Cancel", exact: true}).click();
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
  const otherContext = await newClientContext(browser,{ baseURL: "http://localhost:3200" });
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
  const otherContext = await newClientContext(browser,{ baseURL: "http://localhost:3200" });
  try {
    const other = await otherContext.newPage(); await login(other, 1); await other.goto(url);
    const a = page.locator(".sv-postgres-editor"), b = other.locator(".sv-postgres-editor");
    await expect(b).toHaveAttribute("contenteditable", "true");
    await a.locator("p").first().click();
    await b.locator("p").first().click();
    // Submit each insertion as one transaction from the same initial cursor.
    // Clicking after a remote partial word arrives can intentionally split it.
    await Promise.all([page.keyboard.insertText("Alice "),other.keyboard.insertText("Bob ")]);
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
  await page.getByRole("button", { name: "Open recovery", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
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

async function standalone(page: Page) {
  await login(page);
  await page.goto('/dashboard/postgres-documents');
  await page.getByLabel('Document title', {exact:true}).fill(`Regression ${crypto.randomUUID()}`);
  await page.getByRole('button',{name:'Create document',exact:true}).click();
  await expect(page.locator('.sv-postgres-editor')).toHaveAttribute('contenteditable','true');
}
async function memoryOnly(page: Page) {
  await page.route('**/steps', route => route.abort());
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if(key.startsWith('postgres-editor:')) throw new DOMException('Quota exceeded','QuotaExceededError');
      return original.call(this,key,value);
    };
  });
  await page.locator('.sv-postgres-editor').fill('Memory-only document regression');
  await expect(page.locator('[data-editor-recovery-failed="true"]')).toBeVisible();
}
test('standalone document access changes revoke a connected collaborator while preserving pending recovery',async({page,browser})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  const context=await newClientContext(browser);
  try {
    await page.getByLabel('Collaborator email').fill('postgres-e2e-1@example.test');
    await page.getByRole('button',{name:'Share document',exact:true}).click();
    const member=page.getByRole('region',{name:'Access for postgres-e2e-1@example.test',exact:true});
    await expect(member).toBeVisible();
    const other=await context.newPage();await login(other,1);await other.goto(page.url());
    const remote=other.locator('.sv-postgres-editor');
    await expect(remote).toHaveAttribute('contenteditable','true');
    expect((await other.request.get(`/api/postgres/documents/${id}/members`)).status()).toBe(403);
    await member.getByRole('combobox').selectOption('viewer');
    await expect(remote).toHaveAttribute('contenteditable','false');
    await expect(other.getByRole('button',{name:'Save version',exact:true})).toHaveCount(0);
    expect((await other.request.post(`/api/postgres/documents/${id}/rename`,{headers:{origin:'http://localhost:3200'},data:{title:'Denied',expectedRevision:0}})).status()).toBe(403);
    await expect(member.getByRole('combobox')).toBeEnabled();
    await member.getByRole('combobox').selectOption('editor');
    await expect(remote).toHaveAttribute('contenteditable','true');
    await other.route('**/steps',route=>route.request().method()==='POST'?route.abort():route.continue());
    await remote.fill('Keep my work after access ends');
    await expect(other.getByRole('button',{name:'Save version',exact:true})).toBeDisabled();
    await member.getByRole('button',{name:'Remove collaborator',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Cancel", exact: true}).click();
    await expect(member).toBeVisible();
    await member.getByRole('button',{name:'Remove collaborator',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
    await expect(member).toHaveCount(0);
    await expect(other.getByRole('alert').filter({hasText:'Document access ended'})).toBeVisible();
    await expect(remote).toHaveAttribute('contenteditable','false');
    await expect(remote).toContainText('Keep my work after access ends');
    expect((await other.request.get(`/api/postgres/documents/${id}/document`)).status()).toBe(404);
    expect((await other.request.get(`/api/postgres/documents/${id}/versions`)).status()).toBe(404);
    const download=other.waitForEvent('download');
    await other.getByRole('button',{name:'Export current notes recovery',exact:true}).click();
    const stream=await (await download).createReadStream();
    const chunks:Buffer[]=[];for await(const chunk of stream!)chunks.push(Buffer.from(chunk));
    const {readEditorRecovery}=await import('../apps/website/src/lib/postgres/editor-recovery');
    const {postgresEditorSchema}=await import('../apps/website/src/lib/postgres/editor-schema');
    const {Step}=await import('@tiptap/pm/transform');
    const recovery=readEditorRecovery(Buffer.concat(chunks).toString('utf8'))!;
    expect(recovery).not.toBeNull();
    let content=postgresEditorSchema.nodeFromJSON(recovery.content);
    for(const step of recovery.steps)content=Step.fromJSON(postgresEditorSchema,step).apply(content).doc!;
    expect(content.textContent).toBe('Keep my work after access ends');
    const latest=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    expect(postgresEditorSchema.nodeFromJSON(latest.content).textContent).toBe('');
    await other.reload();
    await expect(other.getByRole('alert').filter({hasText:'Document not found'})).toBeVisible();
    await expect(remote).toHaveCount(0);
    const originalRaw=await other.evaluate(()=>localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('postgres-editor:'))!));
    expect(readEditorRecovery(originalRaw)).toEqual(recovery);
    // Include unreadable bytes, but exclude another account and another document.
    await other.evaluate(({id})=>{
      const key=Object.keys(localStorage).find(key=>key.startsWith('postgres-editor:'))!;
      localStorage.setItem(`${key}:unreadable`,'unreadable original bytes');
      localStorage.setItem(key.replace(`:${id}:`,':other-document:'),'another document');
      localStorage.setItem(`postgres-editor:v1:another-user:${id}:copy`,'another account');
    },{id});
    await other.reload();
    const downloads=other.getByRole('button',{name:/Download saved document recovery/});
    await expect(downloads).toHaveCount(2);
    const exported:string[]=[];
    for(let n=0;n<2;n++) {
      const event=other.waitForEvent('download');await downloads.nth(n).click();
      const stream=await (await event).createReadStream();
      const bytes:Buffer[]=[];for await(const chunk of stream!)bytes.push(Buffer.from(chunk));
      exported.push(Buffer.concat(bytes).toString('utf8'));
    }
    expect(exported.sort()).toEqual([originalRaw!,'unreadable original bytes'].sort());
    expect((await other.request.get(`/api/postgres/documents/${id}/document`)).status()).toBe(404);
    expect(await other.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('postgres-editor:')).length)).toBe(4);
  }finally{await context.close();}
});

for(const lostRole of ['viewer',null] as const) test(`standalone access recovery resumes after a real ${lostRole?'403':'404'} save rejection`,async({page,browser})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  const headers={origin:'http://localhost:3200'};
  expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role:'editor'}})).ok()).toBe(true);
  const members=await (await page.request.get(`/api/postgres/documents/${id}/members`)).json();
  const member=members.items.find((m:{email:string})=>m.email==='postgres-e2e-1@example.test');
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();await login(other,1);await other.goto(page.url());
    const remote=other.locator('.sv-postgres-editor');
    await expect(remote).toHaveAttribute('contenteditable','true');
    const metadata=await (await other.request.get(`/api/postgres/documents/${id}`)).json();
    // Hold only metadata stale to exercise a write racing the permission poll.
    await other.route(`**/api/postgres/documents/${id}`,route=>route.fulfill({json:metadata}));
    expect((await page.request.post(`/api/postgres/documents/${id}/members`,{headers,data:{userId:member.userId,expectedRole:'editor',role:lostRole}})).ok()).toBe(true);
    const denied=other.waitForResponse(r=>r.url().endsWith('/steps') && r.request().method()==='POST' && r.status()===(lostRole?403:404));
    await remote.fill('Pending recovered edits');await denied;
    await expect(remote).toHaveAttribute('contenteditable','false');
    await other.unroute(`**/api/postgres/documents/${id}`);
    const resume=other.getByRole('button',{name:'Check access and resume editing',exact:true});
    await resume.click();
    await expect(other.getByRole('alert').filter({hasText:lostRole?'Editing access has not been restored.':'Document not found'}).first()).toBeVisible();
    await expect(resume).toBeEnabled();
    await expect(remote).toHaveAttribute('contenteditable','false');
    expect((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).version).toBe(0);
    // Work committed by another editor must survive the resumed batch's rebase.
    await page.locator('.sv-postgres-editor').fill('Owner work. ');
    await expect.poll(async()=> (await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).version).toBe(1);
    expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role:'editor'}})).ok()).toBe(true);
    await resume.click();
    await expect(remote).toHaveAttribute('contenteditable','true');
    await expect(other.getByTestId('editor-status')).toHaveText('Shared notes saved.');
    await expect(remote).toContainText('Owner work. ');
    await expect(remote).toContainText('Pending recovered edits');
    const {postgresEditorSchema}=await import('../apps/website/src/lib/postgres/editor-schema');
    const latest=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    const text=postgresEditorSchema.nodeFromJSON(latest.content).textContent;
    expect(text.split('Pending recovered edits')).toHaveLength(2);
    expect(text).toContain('Owner work. ');
    await expect.poll(()=>other.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('postgres-editor:')).length)).toBe(0);
    await other.reload();
    await expect(remote).toContainText('Pending recovered edits');
  }finally{await context.close();}
});

test('standalone discussions preserve retries, replies, mentions and revoked notification access',async({page,browser})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');const headers={origin:'http://localhost:3200'};
  for(const [email,role] of [['postgres-e2e-1@example.test','editor'],['postgres-e2e-2@example.test','viewer']])
    expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email,role}})).ok()).toBe(true);
  const comments=page.getByRole('region',{name:'Document comments',exact:true});
  const editor=page.locator('.sv-postgres-editor');
  await editor.fill('The selected argument');
  await expect.poll(async()=> (await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).version).toBe(1);
  await editor.evaluate(element=>{
    (element as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element.querySelector('p')!);
    const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await comments.getByLabel('New comment',{exact:true}).fill('Please review this argument');
  await comments.getByRole('combobox',{name:'Mention in comment',exact:true}).selectOption({label:'Student 2'});
  let dropped=false;
  await page.route(`**/documents/${id}/comments`,async route=>{
    if(route.request().method()==='POST' && !dropped) {dropped=true;await route.fetch();await route.abort();}
    else await route.continue();
  });
  await comments.getByRole('button',{name:'Add comment',exact:true}).click();
  await expect(comments.getByRole('button',{name:'Retry comment action',exact:true})).toBeVisible();
  await comments.getByRole('button',{name:'Add comment',exact:true}).click();
  await expect(comments.getByRole('region',{name:'Selected comment',exact:true})).toContainText('Please review this argument');
  await expect(editor.locator('[data-comment]')).toContainText('The selected argument');
  expect((await (await page.request.get(`/api/postgres/documents/${id}/comments`)).json()).items).toHaveLength(1);
  const contexts=await Promise.all([newClientContext(browser),newClientContext(browser)]);
  try {
    const editorPage=await contexts[0].newPage();await login(editorPage,1);await editorPage.goto(page.url());
    await editorPage.getByRole('button',{name:/Comment by Student 0/}).click();
    await editorPage.getByLabel('Reply',{exact:true}).fill('Second opinion');
    await editorPage.getByRole('button',{name:'Send reply',exact:true}).click();
    await expect(comments.getByRole('region',{name:'Selected comment',exact:true})).toContainText('Second opinion');
    await comments.getByRole('combobox',{name:'Assigned collaborator',exact:true}).selectOption({label:'Student 1'});
    await expect(comments.getByRole('combobox',{name:'Assigned collaborator',exact:true})).toBeEnabled();
    await comments.getByRole('button',{name:'Resolve comment',exact:true}).click();
    await comments.getByRole('button',{name:'Reopen comment',exact:true}).click();
    await expect(comments.getByRole('button',{name:'Resolve comment',exact:true})).toBeVisible();
    const viewerPage=await contexts[1].newPage();await login(viewerPage,2);await viewerPage.goto(page.url());
    await expect(viewerPage.getByRole('button',{name:'Add comment',exact:true})).toHaveCount(0);
    const notices=await (await viewerPage.request.get('/api/postgres/notifications')).json();
    expect(notices.items.filter((n:{document_id:string})=>n.document_id===id)).toHaveLength(1);
    await viewerPage.getByText('Document notifications',{exact:true}).click();
    const mentionLink=viewerPage.getByRole('link',{name:/mention: Please review this argument/}).and(viewerPage.locator(`a[href*="document=${id}&"]`));
    await mentionLink.click();
    await expect(viewerPage.getByRole('region',{name:'Selected comment',exact:true})).toContainText('Second opinion');
    await viewerPage.getByText('Document notifications',{exact:true}).click();
    const notification=viewerPage.locator('p').filter({has:mentionLink});
    await notification.getByRole('button',{name:'Mark notification read',exact:true}).click();
    await expect(notification.getByRole('button',{name:'Mark notification read',exact:true})).toHaveCount(0);
    const members=await (await page.request.get(`/api/postgres/documents/${id}/members`)).json();
    const viewer=members.items.find((m:{email:string})=>m.email==='postgres-e2e-2@example.test');
    expect((await page.request.post(`/api/postgres/documents/${id}/members`,{headers,data:{userId:viewer.userId,expectedRole:'viewer',role:null}})).ok()).toBe(true);
    expect((await (await viewerPage.request.get('/api/postgres/notifications')).json()).items.filter((n:{document_id:string})=>n.document_id===id)).toEqual([]);
    expect((await viewerPage.request.get(`/api/postgres/documents/${id}/comments`)).status()).toBe(404);
    await comments.getByRole('button',{name:'Delete comment',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
    await expect(comments.getByRole('button',{name:/Comment by Student 0/})).toHaveCount(0);
  }finally{await Promise.all(contexts.map(context=>context.close()));}
});

test('standalone reply drafts stay with their threads through lost and delayed acknowledgements',async({page})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  const endpoint=`/api/postgres/documents/${id}/comments`;
  const headers={origin:'http://localhost:3200'};
  const threads=[];
  for(const quote of ['Thread A','Thread B']) {
    const response=await page.request.post(endpoint,{headers,data:{kind:'create',requestId:crypto.randomUUID(),body:`Start ${quote}`,quote}});
    expect(response.ok()).toBe(true);threads.push((await response.json()).id);
  }
  const select=(name:string)=>page.getByRole('button',{name:`Comment by Student 0: ${name}`,exact:true}).click();
  const reply=page.getByRole('textbox',{name:'Reply',exact:true});
  await select('Thread A');await reply.fill('Draft A');
  await select('Thread B');await expect(reply).toHaveValue('');await reply.fill('Draft B');
  await select('Thread A');await expect(reply).toHaveValue('Draft A');
  let attempts=0;let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const requestIds:string[]=[];
  await page.route(`**/documents/${id}/comments`,async route=>{
    if(route.request().method()==='POST' && route.request().postDataJSON().kind==='reply') {
      requestIds.push(route.request().postDataJSON().requestId);
      const response=await route.fetch();attempts++;
      if(attempts===1){await route.abort();return;}
      await held;await route.fulfill({response});return;
    }
    await route.continue();
  });
  await page.getByRole('button',{name:'Send reply',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retry comment action',exact:true})).toBeVisible();
  await expect(reply).toBeDisabled();
  await select('Thread B');await expect(reply).toHaveValue('Draft B');await reply.fill('Updated draft B');
  await select('Thread A');await page.getByRole('button',{name:'Send reply',exact:true}).click();
  await expect.poll(()=>attempts).toBe(2);
  await select('Thread B');release();
  await expect(reply).toBeEnabled();await expect(reply).toHaveValue('Updated draft B');
  expect(requestIds[0]).toBe(requestIds[1]);
  const saved=await (await page.request.get(`${endpoint}/${threads[0]}`)).json();
  expect(saved.items.map((m:{body:string})=>m.body)).toEqual(['Start Thread A','Draft A']);
  const untouched=await (await page.request.get(`${endpoint}/${threads[1]}`)).json();
  expect(untouched.items.map((m:{body:string})=>m.body)).toEqual(['Start Thread B']);
  await select('Thread A');await expect(reply).toHaveValue('');
});

for(const kind of ['create','reply'] as const)test(`standalone uncertain ${kind} survives permission rejection and dedicated retry`,async({page,browser})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  const endpoint=`/api/postgres/documents/${id}/comments`;const headers={origin:'http://localhost:3200'};
  const share=async(role:string)=>expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role}})).ok()).toBe(true);
  await share('editor');
  const initial=await page.request.post(endpoint,{headers,data:{kind:'create',requestId:crypto.randomUUID(),body:'Initial discussion',quote:'Original thread'}});
  expect(initial.ok()).toBe(true);const initialId=(await initial.json()).id;
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();await login(other,1);await other.goto(page.url());
    if(kind==='reply')await other.getByRole('button',{name:'Comment by Student 0: Original thread',exact:true}).click();
    const field=other.getByRole('textbox',{name:kind==='create'?'New comment':'Reply',exact:true});
    await field.fill(`Saved ${kind} once`);
    const ids:string[]=[];let rejection=0;
    await other.route(`**/documents/${id}/comments`,async route=>{
      if(route.request().method()!=='POST'){await route.continue();return;}
      ids.push(route.request().postDataJSON().requestId);
      if(ids.length===2)await share('viewer');
      const response=await route.fetch();
      if(ids.length===1){expect(response.ok()).toBe(true);await route.abort();return;}
      if(ids.length===2)rejection=response.status();
      await route.fulfill({response});
    });
    const send=other.getByRole('button',{name:kind==='create'?'Add comment':'Send reply',exact:true});
    await send.click();
    const retry=other.getByRole('button',{name:'Retry comment action',exact:true});
    await expect(retry).toBeVisible();await retry.click();
    await expect.poll(()=>rejection).toBe(403);
    await expect(other.getByRole('alert').filter({hasText:'Editor access required'})).toBeVisible();
    await share('editor');
    await expect(send).toBeEnabled();
    await expect(field).toBeDisabled();
    if(kind==='reply')await retry.click();else await send.click();
    await expect(field).toBeEnabled();await expect(field).toHaveValue('');
    expect(ids).toHaveLength(3);expect(new Set(ids).size).toBe(1);
    const threads=await (await page.request.get(endpoint)).json();
    expect(threads.items).toHaveLength(kind==='create'?2:1);
    const threadId=kind==='create'?ids[0]:initialId;
    const messages=await (await page.request.get(`${endpoint}/${threadId}`)).json();
    expect(messages.items.filter((m:{body:string})=>m.body===`Saved ${kind} once`)).toHaveLength(1);
    const notices=await (await page.request.get('/api/postgres/notifications')).json();
    expect(notices.items.filter((n:{document_id:string})=>n.document_id===id)).toHaveLength(1);
  }finally{await context.close();}
});

test('standalone delayed comment acknowledgement does not anchor changed document content',async({page})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');const editor=page.locator('.sv-postgres-editor');
  await editor.fill('Original selected text');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await editor.evaluate(element=>{
    (element as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element.querySelector('p')!);
    const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));
  });
  await page.getByRole('textbox',{name:'New comment',exact:true}).fill('About the original text');
  let committed=false;let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route(`**/documents/${id}/comments`,async route=>{
    if(route.request().method()!=='POST'){await route.continue();return;}
    const response=await route.fetch();expect(response.ok()).toBe(true);committed=true;
    await held;await route.fulfill({response});
  });
  try {
    await page.getByRole('button',{name:'Add comment',exact:true}).click();await expect.poll(()=>committed).toBe(true);
    await editor.fill('Different replacement text');
    release();
    await expect(page.getByRole('region',{name:'Selected comment',exact:true})).toContainText('About the original text');
    await expect(editor).toHaveText('Different replacement text');await expect(editor.locator('[data-comment]')).toHaveCount(0);
    await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
    const snapshot=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    expect(JSON.stringify(snapshot.content)).not.toContain('"type":"comment"');
  }finally{release();}
});

test('saved status immediately becomes pending while the next edit awaits server acknowledgement',async({page})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  const editor=page.locator('.sv-postgres-editor'),status=page.getByTestId('editor-status');
  await editor.fill('Acknowledged text');await expect(status).toHaveText('Shared notes saved.');
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  let started=false;
  await page.route(`**/api/postgres/documents/${id}/steps`,async route=>{
    if(route.request().method()!=='POST'){await route.continue();return;}
    started=true;await gate;await route.continue();
  });
  try{
    await editor.fill('New text waiting for acknowledgement');
    await expect(status).toHaveText('Saving shared notes…');
    await expect.poll(()=>started).toBe(true);
    const before=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    expect(JSON.stringify(before.content)).toContain('Acknowledged text');
    expect(JSON.stringify(before.content)).not.toContain('New text waiting');
    await expect(status).toHaveText('Saving shared notes…');
  }finally{release();}
  await expect(status).toHaveText('Shared notes saved.');
  const after=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
  expect(JSON.stringify(after.content)).toContain('New text waiting for acknowledgement');
});

test('standalone rich toolbar persists tables, tasks and marks for collaborators and viewers',async({page,browser})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');const editor=page.locator('.sv-postgres-editor');
  const toolbar=page.getByRole('group',{name:'Document formatting',exact:true});
  await editor.fill('Formatted argument');
  await editor.evaluate(element=>{
    (element as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element.querySelector('p')!);
    const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));
  });
  for(const name of ['Bold','Highlight','Superscript'])await toolbar.getByRole('button',{name,exact:true}).click();
  await expect(editor.locator('strong')).toHaveText('Formatted argument');
  await expect(editor.locator('mark')).toHaveText('Formatted argument');
  await expect(editor.locator('sup')).toHaveText('Formatted argument');
  await toolbar.getByRole('button',{name:'Task list',exact:true}).click();
  await editor.getByRole('checkbox').check();
  await expect(editor.getByRole('checkbox')).toBeChecked();
  // Leave the task before adding a table, preserving the formatted task text.
  await editor.locator('li p').first().evaluate(element=>{(element.closest('[contenteditable]') as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element);range.collapse(false);const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));});
  await page.keyboard.press('Enter');await page.keyboard.press('Enter');
  await toolbar.getByRole('button',{name:'Insert table',exact:true}).click();
  await expect(editor.locator('table')).toHaveCount(1);
  await editor.locator('th p').first().click();await page.keyboard.type('Evidence');
  await toolbar.getByRole('button',{name:'Add table row',exact:true}).click();
  await toolbar.getByRole('button',{name:'Add table column',exact:true}).click();
  await expect(editor.locator('tr')).toHaveCount(3);
  await expect(editor.locator('tr').first().locator('th,td')).toHaveCount(3);
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  const content=(await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content;
  expect(JSON.stringify(content)).toContain('"type":"table"');
  expect(JSON.stringify(content)).toContain('"checked":true');
  await page.reload();
  await expect(editor.locator('table')).toHaveCount(1);await expect(editor.getByRole('checkbox')).toBeChecked();
  await expect(editor.locator('mark')).toHaveText('Formatted argument');
  expect((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content).toEqual(content);
  const headers={origin:'http://localhost:3200'};
  expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role:'editor'}})).ok()).toBe(true);
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();await login(other,1);await other.goto(page.url());
    const remote=other.locator('.sv-postgres-editor');
    await expect(remote.locator('table')).toHaveCount(1);await expect(remote.getByRole('checkbox')).toBeChecked();
    await remote.getByRole('checkbox').uncheck();
    await expect(editor.getByRole('checkbox')).not.toBeChecked();
    expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role:'viewer'}})).ok()).toBe(true);
    await expect(remote).toHaveAttribute('contenteditable','false');
    await expect(other.getByRole('group',{name:'Document formatting',exact:true}).getByRole('button',{name:'Insert table',exact:true})).toBeDisabled();
    await remote.getByRole('checkbox').click();await expect(remote.getByRole('checkbox')).not.toBeChecked();
    await expect(editor.getByRole('checkbox')).not.toBeChecked();
  }finally{await context.close();}
});

test('standalone toolbar toggles formatting off and persists heading and table deletions',async({page})=>{
  await standalone(page);const id=new URL(page.url()).searchParams.get('document');
  const editor=page.locator('.sv-postgres-editor');const toolbar=page.getByRole('group',{name:'Document formatting',exact:true});
  await editor.fill('Toolbar coverage');
  await editor.evaluate(element=>{(element as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element.querySelector('p')!);const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));});
  for(const [name,tag] of [['Bold','strong'],['Italic','em'],['Underline','u'],['Strikethrough','s'],['Highlight','mark'],['Subscript','sub'],['Superscript','sup']]){
    const button=toolbar.getByRole('button',{name,exact:true});await button.click();await expect(editor.locator(tag)).toHaveText('Toolbar coverage');await button.click();await expect(editor.locator(tag)).toHaveCount(0);
  }
  await toolbar.getByRole('combobox',{name:'Paragraph style',exact:true}).selectOption('2');await expect(editor.locator('h2')).toHaveText('Toolbar coverage');
  await expect.poll(async()=> (await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content.content[0].type).toBe('heading');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  let saved=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
  expect(saved.content.content[0]).toMatchObject({type:'heading',attrs:{level:2}});
  expect(saved.content.content[0].content[0].marks).toBeUndefined();
  await toolbar.getByRole('combobox',{name:'Paragraph style',exact:true}).selectOption('0');
  // Collapse the formatting selection before typing; blank-area clicks can
  // retain it in Chromium and Enter would replace the selected source text.
  await editor.evaluate(element=>{(element as HTMLElement).focus();const range=document.createRange();range.selectNodeContents(element);range.collapse(false);const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));});
  await page.keyboard.press('Enter');
  await expect(editor).toContainText('Toolbar coverage');
  await toolbar.getByRole('button',{name:'Insert table',exact:true}).click();
  await editor.locator('td p').first().click();
  await toolbar.getByRole('button',{name:'Delete table row',exact:true}).click();await expect(editor.locator('tr')).toHaveCount(1);
  await editor.locator('th p').first().click();
  await toolbar.getByRole('button',{name:'Delete table column',exact:true}).click();await expect(editor.locator('th')).toHaveCount(1);
  await expect.poll(async()=>{
    const value=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    const table=value.content.content.find((n:{type:string})=>n.type==='table');
    return table?[table.content.length,table.content[0].content.length]:null;
  }).toEqual([1,1]);
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  saved=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
  const table=saved.content.content.find((n:{type:string})=>n.type==='table');expect(table.content).toHaveLength(1);expect(table.content[0].content).toHaveLength(1);
  await toolbar.getByRole('button',{name:'Delete table',exact:true}).click();await expect(editor.locator('table')).toHaveCount(0);
  await expect.poll(async()=>JSON.stringify((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content).includes('"type":"table"')).toBe(false);
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');await page.reload();
  await expect(editor).toContainText('Toolbar coverage');await expect(editor.locator('h2,table,strong,em,u,s,mark,sub,sup')).toHaveCount(0);
});

test('standalone offline table edits survive reload and reconnect',async({page})=>{
  await standalone(page);const editor=page.locator('.sv-postgres-editor');
  await page.route('**/steps',route=>route.request().method()==='POST'?route.abort():route.continue());
  await page.context().setOffline(true);
  await page.getByRole('button',{name:'Insert table',exact:true}).click();
  await editor.locator('td p').first().click();await page.keyboard.type('Offline cell');
  await expect(editor).toContainText('Offline cell');
  await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('postgres-editor:') && JSON.parse(localStorage.getItem(key)!).steps.length>1))).toBe(true);
  await page.context().setOffline(false);
  await page.reload();await expect(editor.locator('table')).toHaveCount(1);await expect(editor).toContainText('Offline cell');
  await page.unroute('**/steps');await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await page.reload();await expect(editor.locator('table')).toHaveCount(1);await expect(editor).toContainText('Offline cell');
});

test('standalone remote row deletion preserves unsaved collaborator cell edits',async({page,browser})=>{
  await standalone(page);const id=new URL(page.url()).searchParams.get('document');const editor=page.locator('.sv-postgres-editor');
  await page.getByRole('button',{name:'Insert table',exact:true}).click();await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers:{origin:'http://localhost:3200'},data:{email:'postgres-e2e-1@example.test',role:'editor'}})).ok()).toBe(true);
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();await login(other,1);await other.goto(page.url());const remote=other.locator('.sv-postgres-editor');
    await other.route('**/steps',route=>route.request().method()==='POST'?route.abort():route.continue());
    await remote.locator('td p').first().click();await other.keyboard.type('UNSAVED CELL');
    await expect(remote).toContainText('UNSAVED CELL');
    await editor.locator('td p').first().click();await page.getByRole('button',{name:'Delete table row',exact:true}).click();
    await expect(editor.locator('tr')).toHaveCount(1);
    await expect(other.getByRole('alert').filter({hasText:'A remote change would discard unsaved edits'})).toBeVisible();
    await expect(remote).toContainText('UNSAVED CELL');await expect(remote.locator('tr')).toHaveCount(2);
    await expect(remote).toHaveAttribute('contenteditable','false');
  }finally{await context.close();}
});

test('standalone clipboard rejects unsafe expansion and preserves valid merged cells',async({page})=>{
  await standalone(page);const id=new URL(page.url()).searchParams.get('document');const editor=page.locator('.sv-postgres-editor');
  await page.getByRole('button',{name:'Insert table',exact:true}).click();
  await editor.locator('td p').first().click();await page.keyboard.type('Keep this');
  await expect.poll(async()=>JSON.stringify((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content).includes('Keep this')).toBe(true);
  const before=(await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content;
  const paste=async(html:string)=>editor.evaluate((element,html)=>{
    const clipboardData=new DataTransfer();clipboardData.setData('text/html',html);clipboardData.setData('text/plain','clipboard text');
    const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true});
    // Firefox does not retain supplied data in constructed clipboard events.
    Object.defineProperty(event,'clipboardData',{value:clipboardData});
    if(event.clipboardData?.getData('text/html')!==html)throw new Error('Clipboard HTML was not supplied');
    element.dispatchEvent(event);
  },html);
  await paste('<table><tr><td colspan="10000000">Unsafe</td></tr><tr><td>Small</td></tr></table>');
  await expect(editor).toContainText('Keep this');await expect(editor).not.toContainText('Unsafe');
  await paste('<table><tr><td rowspan="10000000">Unsafe</td></tr></table>');
  await expect(editor).not.toContainText('Unsafe');
  expect((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content).toEqual(before);
  // A caret in the first cell lets the table paste handler preserve a 2x2 merge.
  await editor.locator('th p').first().click();
  await paste('<table><tr><td rowspan="2">Merged left</td><td>Top right</td></tr><tr><td>Bottom right</td></tr></table>');
  await expect(editor.locator('td[rowspan="2"]')).toHaveText('Merged left');
  await expect(editor).toContainText('Top right');await expect(editor).toContainText('Bottom right');
  await expect.poll(async()=>JSON.stringify((await (await page.request.get(`/api/postgres/documents/${id}/document`)).json()).content).includes('Merged left')).toBe(true);
  await page.reload();await expect(editor.locator('td[rowspan="2"]')).toHaveText('Merged left');
  await expect(editor).toContainText('Top right');await expect(editor).toContainText('Bottom right');
});

test('standalone session refetch failure retains memory-only edits', async ({page}) => {
  await standalone(page);
  await memoryOnly(page);
  await page.route('**/auth/get-session',route => route.fulfill({status:503,json:{error:'Temporary session outage'}}));
  await expect.poll(async () => {
    await page.evaluate(() => {
      Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
      window.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
      window.dispatchEvent(new Event('visibilitychange'));
    });
    return page.getByRole('alert').filter({hasText:'Temporary session outage'}).isVisible();
  }).toBe(true);
  await expect(page.getByRole('alert').filter({hasText:'Temporary session outage'})).toBeVisible();
  await expect(page.locator('.sv-postgres-editor')).toHaveText('Memory-only document regression');
  await page.unroute('**/auth/get-session');
  await page.unroute('**/steps');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await page.reload();
  await expect(page.locator('.sv-postgres-editor')).toHaveText('Memory-only document regression');
});
test('standalone browser Back cancellation preserves edits and forward history', async ({page}) => {
  await standalone(page);
  const url = page.url();
  await memoryOnly(page);
  await page.evaluate(() => history.back());
  await page.getByRole('dialog').getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(page).toHaveURL(url);
  await expect(page.locator('.sv-postgres-editor')).toHaveText('Memory-only document regression');
  await page.unroute('**/steps');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await expect(page.locator('[data-editor-recovery-failed="true"]')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByLabel('Document title',{exact:true})).toBeVisible();
  await page.goForward();
  await expect(page.locator('.sv-postgres-editor')).toHaveText('Memory-only document regression');
});
test('standalone title polling does not overwrite a concurrent rename', async ({page}) => {
  await standalone(page);
  const id = new URL(page.url()).searchParams.get('document');
  await page.getByLabel('New title',{exact:true}).fill('Stale local title');
  const response = await page.request.post(`/api/postgres/documents/${id}/rename`,{headers:{origin:'http://localhost:3200'},data:{title:'Collaborator title',expectedRevision:0}});
  expect(response.ok()).toBe(true);
  await expect(page.getByRole('heading',{name:'Collaborator title',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Rename',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Document title changed'})).toBeVisible();
  await expect(page.getByLabel('New title',{exact:true})).toHaveValue('Stale local title');
  await expect(page.getByRole('heading',{name:'Collaborator title',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Discard title edit'}).click();
  await page.getByLabel('New title',{exact:true}).fill('Reviewed title');
  await page.getByRole('button',{name:'Rename',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Reviewed title',exact:true})).toBeVisible();
});
test('standalone document list loads and opens a later page', async ({page}) => {
  await standalone(page);
  const id = new URL(page.url()).searchParams.get('document')!;
  await page.route('**/api/postgres/documents?*',route => route.fulfill({json:{items:[{id,title:'Later page document',revision:0,archived:false,role:'admin'}],nextCursor:null}}));
  await page.route('**/api/postgres/documents',route => route.fulfill({json:{items:[],nextCursor:'next-page'}}));
  await page.getByRole('button',{name:'All documents',exact:true}).click();
  await page.getByRole('button',{name:'Load more documents',exact:true}).click();
  await page.getByRole('button',{name:'Later page document',exact:true}).click();
  await expect(page.locator('.sv-postgres-editor')).toHaveAttribute('contenteditable','true');
  expect(new URL(page.url()).searchParams.get('document')).toBe(id);
});

test('standalone expired session preserves quota-blocked edits as downloadable recovery', async ({page}) => {
  await standalone(page);
  await memoryOnly(page);
  const id = new URL(page.url()).searchParams.get('document');
  // Revoke the actual session, so both UI and protected API enforce sign-in.
  expect((await page.request.post('/api/postgres/auth/sign-out',{headers:{origin:'http://localhost:3200'},data:{}})).ok()).toBe(true);
  await expect.poll(async () => {
    await page.evaluate(() => {
      Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
      window.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
      window.dispatchEvent(new Event('visibilitychange'));
    });
    return page.getByLabel('Password',{exact:true}).isVisible();
  }).toBe(true);
  await expect(page.locator('.sv-postgres-editor')).toHaveCount(0);
  expect((await page.request.get(`/api/postgres/documents/${id}`)).status()).toBe(401);
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Download expired session recovery 1',exact:true}).click();
  const saved = await download;
  const stream = await saved.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  const {readEditorRecovery} = await import('../apps/website/src/lib/postgres/editor-recovery');
  const {postgresEditorSchema} = await import('../apps/website/src/lib/postgres/editor-schema');
  const {Step} = await import('@tiptap/pm/transform');
  const recovery = readEditorRecovery(raw)!;
  expect(recovery).not.toBeNull();
  let content = postgresEditorSchema.nodeFromJSON(recovery.content);
  for (const step of recovery.steps) content = Step.fromJSON(postgresEditorSchema,step).apply(content).doc!;
  expect(content.textContent).toBe('Memory-only document regression');
  await page.getByLabel('Email',{exact:true}).fill('postgres-e2e-0@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Postgres-e2e-password-123!');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.getByText('Signed in as Student 0')).toBeVisible();
  await expect(page.getByRole('button',{name:'Download expired session recovery 1',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Dismiss expired session recovery',exact:true}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Cancel", exact: true}).click();
  await expect(page.getByRole('button',{name:'Download expired session recovery 1',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Dismiss expired session recovery',exact:true}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
  await expect(page.getByRole('region',{name:'Expired session recovery'})).toHaveCount(0);
});

test('standalone history restores connected editors and rejects a stale restore',async({page,browser})=>{
  await standalone(page);
  const editor=page.locator('.sv-postgres-editor');
  const content=(target:typeof editor)=>target.evaluate(element=>{
    const copy=element.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.ProseMirror-widget').forEach(widget=>widget.remove());
    return copy.textContent;
  });
  await editor.fill('First approved text');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await page.getByLabel('Version label',{exact:true}).fill('Approved baseline');
  await page.getByRole('button',{name:'Save version',exact:true}).click();
  await expect(page.getByText('Version saved.',{exact:true})).toBeVisible();
  await page.getByLabel('Collaborator email').fill('postgres-e2e-1@example.test');
  await page.getByRole('button',{name:'Share document',exact:true}).click();
  await expect(page.getByText('Document shared.',{exact:true})).toBeVisible();
  await editor.fill('Later collaborative text');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();
    await login(other,1); await other.goto(page.url());
    const remote=other.locator('.sv-postgres-editor');
    await expect(remote).toHaveAttribute('contenteditable','true');
    await expect.poll(()=>content(remote)).toBe('Later collaborative text');
    await page.getByRole('button',{name:/View version: Approved baseline/}).click();
    await expect(page.getByRole('region',{name:'Selected version'})).toContainText('First approved text');
    await page.getByRole('button',{name:'Restore selected version',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
    await expect.poll(()=>content(editor)).toBe('First approved text');
    await expect.poll(()=>content(remote)).toBe('First approved text');
    await page.getByRole('button',{name:/View version: restore-checkpoint/}).click();
    await expect(page.getByRole('region',{name:'Selected version'})).toContainText('Later collaborative text');
    await page.getByRole('button',{name:/View version: Approved baseline/}).click();
    await remote.fill('New collaborator work');
    await expect(other.getByTestId('editor-status')).toHaveText('Shared notes saved.');
    await expect.poll(()=>content(editor)).toBe('New collaborator work');
    await page.getByRole('button',{name:'Restore selected version',exact:true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm", exact: true}).click();
    await expect(page.getByRole('alert').filter({hasText:'Document changed. Select the version again'})).toBeVisible();
    await expect.poll(()=>content(editor)).toBe('New collaborator work');
    await page.route('**/steps',route=>route.abort());
    await editor.fill('Pending local text');
    await expect(page.getByRole('button',{name:'Save version',exact:true})).toBeDisabled();
    await expect(page.getByRole('button',{name:'Restore selected version',exact:true})).toBeDisabled();
    await page.unroute('**/steps');
    await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
    await page.reload();
    await expect.poll(()=>content(editor)).toBe('Pending local text');
    await expect(page.getByRole('button',{name:/View version: Approved baseline/})).toBeVisible();
  } finally {await context.close();}
});

test('standalone history loads older versions through the real paginated API',async({page})=>{
  await standalone(page);
  const id=new URL(page.url()).searchParams.get('document');
  for(let n=0;n<55;n++) {
    const result=await page.request.post(`/api/postgres/documents/${id}/versions`,{headers:{origin:'http://localhost:3200'},data:{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0,label:`Saved draft ${n}`}});
    expect(result.ok()).toBe(true);
  }
  await page.reload();
  await expect(page.getByRole('button',{name:/View version: Saved draft 54 —/})).toBeVisible();
  await expect(page.getByRole('button',{name:/View version: Saved draft 0 —/})).toHaveCount(0);
  await page.getByRole('button',{name:'Load older versions',exact:true}).click();
  await page.getByRole('button',{name:/View version: Saved draft 0 —/}).click();
  await expect(page.getByRole('region',{name:'Selected version'})).toBeVisible();
});

for (const quota of [false,true]) test(`standalone restore preserves unsaved collaborator edits${quota?' with full storage':''}`,async({page,browser})=>{
  await standalone(page);
  const editor=page.locator('.sv-postgres-editor');
  const saved=page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/steps'));
  await editor.fill('Original draft');
  expect((await saved).ok()).toBe(true);
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  await expect(page.getByText('Wait for your current edits to save before saving or restoring a version.',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Save version',exact:true})).toBeEnabled();
  await page.getByLabel('Version label',{exact:true}).fill('Restore target');
  await page.getByRole('button',{name:'Save version',exact:true}).click();
  await expect(page.getByText('Version saved.',{exact:true})).toBeVisible();
  await editor.fill('Current document');
  await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
  const id=new URL(page.url()).searchParams.get('document');
  const headers={origin:'http://localhost:3200'};
  const versions=await (await page.request.get(`/api/postgres/documents/${id}/versions`)).json();
  const target=versions.items.find((item:{label:string})=>item.label==='Restore target');
  expect((await page.request.post(`/api/postgres/documents/${id}/share`,{headers,data:{email:'postgres-e2e-1@example.test',role:'editor'}})).ok()).toBe(true);
  const context=await newClientContext(browser);
  try {
    const other=await context.newPage();await login(other,1);await other.goto(page.url());
    const remote=other.locator('.sv-postgres-editor');
    await expect(remote).toHaveAttribute('contenteditable','true');
    await expect(remote).toContainText('Current document');
    await other.route('**/steps',route=>route.request().method()==='POST'?route.abort():route.continue());
    if(quota) await other.evaluate(()=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){if(key.startsWith('postgres-editor:'))throw new DOMException('Quota exceeded','QuotaExceededError');return original.call(this,key,value);};
    });
    await remote.evaluate(element=>{
      const node=element.querySelector('p')!.firstChild!;
      const range=document.createRange();range.setStart(node,4);range.collapse(true);
      const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);(element as HTMLElement).focus();
    });
    await other.keyboard.insertText('UNSAVED ');
    await expect(remote).toContainText('UNSAVED');
    const snapshot=await (await page.request.get(`/api/postgres/documents/${id}/document`)).json();
    // An unchanged restore must not replace the document or interrupt the
    // other editor's pending insertion, even when its recovery storage is full.
    const sameResponse=await page.request.post(`/api/postgres/documents/${id}/versions`,{headers,data:{requestId:crypto.randomUUID(),expectedVersion:snapshot.version,expectedRevision:0,label:'Unchanged content'}});
    expect(sameResponse.ok()).toBe(true);
    const same=await sameResponse.json();
    const unchanged=await page.request.post(`/api/postgres/documents/${id}/versions/${same.id}/restore`,{headers,data:{requestId:crypto.randomUUID(),expectedVersion:snapshot.version,expectedRevision:0}});
    expect(unchanged.ok()).toBe(true);
    expect(await unchanged.json()).toEqual({version:snapshot.version});
    const polled=await other.waitForResponse(response=>response.request().method()==='GET' && response.url().includes(`/documents/${id}/steps?version=${snapshot.version}`));
    expect(polled.ok()).toBe(true);
    expect((await polled.json()).steps).toEqual([]);
    await expect(remote).toContainText('CurrUNSAVED ent document');
    await expect(remote).toHaveAttribute('contenteditable','true');
    await expect(other.getByRole('button',{name:'Save version',exact:true})).toBeDisabled();
    await expect(other.getByRole('alert').filter({hasText:'A remote change would discard unsaved edits'})).toHaveCount(0);
    // The unchanged restore still advances the title revision.
    expect((await page.request.post(`/api/postgres/documents/${id}/versions/${target.id}/restore`,{headers,data:{requestId:crypto.randomUUID(),expectedVersion:snapshot.version,expectedRevision:1}})).ok()).toBe(true);
    await expect(other.getByRole('alert').filter({hasText:'A remote change would discard unsaved edits'})).toBeVisible();
    await expect(remote).toContainText('UNSAVED');
    await expect(remote).toHaveAttribute('contenteditable','false');
    await expect(other.getByRole('button',{name:'Save version',exact:true})).toBeDisabled();
    const download=other.waitForEvent('download');
    await other.getByRole('button',{name:'Export current notes recovery',exact:true}).click();
    const stream=await (await download).createReadStream();
    const chunks:Buffer[]=[];for await(const chunk of stream!)chunks.push(Buffer.from(chunk));
    const {readEditorRecovery}=await import('../apps/website/src/lib/postgres/editor-recovery');
    const {postgresEditorSchema}=await import('../apps/website/src/lib/postgres/editor-schema');
    const {Step}=await import('@tiptap/pm/transform');
    const recovery=readEditorRecovery(Buffer.concat(chunks).toString('utf8'))!;
    expect(recovery).not.toBeNull();
    let content=postgresEditorSchema.nodeFromJSON(recovery.content);
    for(const step of recovery.steps)content=Step.fromJSON(postgresEditorSchema,step).apply(content).doc!;
    expect(content.textContent).toBe('CurrUNSAVED ent document');
    await other.getByRole('button',{name:'Preserve recovery and reload latest',exact:true}).click();
    if(quota){
      await expect(other.getByRole('alert').filter({hasText:'Could not preserve recovery'})).toBeVisible();
      await expect(remote).toContainText('UNSAVED');
    }else{
      await expect(remote).toHaveAttribute('contenteditable','true');
      await expect(remote).toContainText('Original draft');
      await expect.poll(()=>other.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('postgres-editor:')).length)).toBe(1);
      const raw=await other.evaluate(()=>localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('postgres-editor:'))!));
      expect(readEditorRecovery(raw)).toEqual(recovery);
      await other.getByText('Shared notes recovery copies (1)',{exact:true}).click();
      await expect(other.getByRole('button',{name:'Export shared notes recovery',exact:true})).toBeVisible();
      // Reopening the original client must pause again rather than replaying
      // its stale insertion into the restored document or deleting the copy.
      await other.getByRole('button',{name:'Open shared notes recovery',exact:true}).click();
      await expect(remote).toContainText('CurrUNSAVED ent document');
      await expect(other.getByRole('alert').filter({hasText:'A remote change would discard unsaved edits'})).toBeVisible();
      await expect(remote).toHaveAttribute('contenteditable','false');
      await expect(other.getByRole('button',{name:'Save version',exact:true})).toBeDisabled();
      const reopened=await other.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('postgres-editor:')).map(key=>localStorage.getItem(key)));
      expect(reopened).toEqual([raw]);
      expect(readEditorRecovery(reopened[0])).toEqual(recovery);
      const latestResponse=await page.request.get(`/api/postgres/documents/${id}/document`);
      expect(latestResponse.ok()).toBe(true);
      const latest=await latestResponse.json();
      expect(postgresEditorSchema.nodeFromJSON(latest.content).textContent).toBe('Original draft');
      expect(latest.version).toBe(snapshot.version+1);
    }
  }finally{await context.close();}
});
