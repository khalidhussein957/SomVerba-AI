import { controlOfflineNetwork } from "./network";
import { signUp, signInOrUp, convexAs } from "./auth";

import { expect, test, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

const contextField = (page: Page) => page.getByLabel("What else do you know? (optional)");
const methodField = (page: Page) => page.getByRole("textbox", { name: /^Methodology/ });
const status = (page: Page) => page.getByRole("status").filter({ hasText: /Draft|draft/ });

async function createBook(page: Page, chapters: 5 | 7 = 5) {
  await signUp(page, `proposal-${crypto.randomUUID()}@example.test`, "Proposal Browser Tester");
  await page.goto("/dashboard/projects");
  await page.getByLabel("University rules and supervisor requirements").fill("Use the selected chapter structure. Review objectives, questions and methodology before confirming.");
  await page.getByRole("combobox", { name: /^Chapter structure/ }).selectOption(String(chapters));
  await page.getByPlaceholder("New project title…").fill("Attendance and student learning");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForURL(/\/dashboard\/projects\/[a-z0-9]+$/);
  await expect(contextField(page)).toBeVisible();
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("__convexAuthJWT"));
    return key ? localStorage.getItem(key) : null;
  });
  expect(token).toBeTruthy();
  const client = new ConvexHttpClient("http://127.0.0.1:3210");
  client.setAuth(token!);
  const projectId = page.url().split("/").pop() as Id<"academicProjects">;
  return { client, projectId, url: page.url(), saved: () => client.query(api.academicProjects.get, { projectId }) };
}

async function pauseDebounce(page: Page) {
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1000);
}

test("proposal signup retries transient auth timeouts without losing the form", async ({ page }) => {
  let failures = 0;
  await page.route("**/api/auth", route => {
    const body = route.request().postDataJSON();
    if (body.args?.params?.flow === "signUp" && failures < 2) {
      failures++;
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Function execution timed out (maximum duration: 1s)" }) });
    }
    return route.continue();
  });
  const book = await createBook(page);
  expect(failures).toBe(2);
  expect(await book.saved()).toBeTruthy();
  await expect(contextField(page)).toBeVisible();
});

test("signup stops after three server failures instead of waiting for navigation", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/auth", route => {
    const body = route.request().postDataJSON();
    if (body.args?.params?.flow === "signUp") {
      attempts++;
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Function execution timed out (maximum duration: 1s)" }) });
    }
    return route.continue();
  });
  await expect(signUp(page, `failed-signup-${crypto.randomUUID()}@example.test`)).rejects.toThrow();
  expect(attempts).toBe(3);
  await expect(page).toHaveURL(/\/auth\/sign-up/);
  await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
});

for (const chapters of [5, 7] as const) {
  test(`${chapters}-chapter draft recovers unsent edits on refresh, then resumes the server copy`, async ({ page, browser }) => {
    const book = await createBook(page, chapters);
    await pauseDebounce(page);
    await contextField(page).fill("Public attendance records only");
    await methodField(page).fill("Compare anonymized records");
    await expect.poll(async () => (await book.saved())?.proposalDraft).toBeUndefined();
    await page.reload();
    await expect(contextField(page)).toHaveValue("Public attendance records only");
    await expect(methodField(page)).toHaveValue("Compare anonymized records");
    await page.clock.resume();
    await expect.poll(async () => (await book.saved())?.proposalDraft?.value.methodology).toBe("Compare anonymized records");
    await expect(status(page)).toHaveText("Draft saved to project.");
    // A successful save removes the active recovery value (the pointer remains
    // as an empty slot so older recovery copies cannot be silently selected).
    await expect.poll(() => page.evaluate(() => {
      const base = Object.keys(sessionStorage).find(k => k.startsWith("proposal-draft:v1:"));
      const active = base && sessionStorage.getItem(base);
      return Boolean(active && localStorage.getItem(active) === null);
    })).toBe(true);
    const auth = await page.context().storageState();
    for (const origin of auth.origins) {
      origin.localStorage = origin.localStorage.filter(entry => !entry.name.startsWith("proposal-draft:"));
    }
    const fresh = await browser.newContext({ storageState: auth });
    try {
      const resumed = await fresh.newPage();
      expect(resumed.viewportSize()).toEqual(page.viewportSize());
      await resumed.goto(book.url);
      expect(await resumed.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("proposal-draft:")))).toEqual([]);
      await expect(contextField(resumed)).toHaveValue("Public attendance records only");
      await expect(methodField(resumed)).toHaveValue("Compare anonymized records");
      await expect(resumed.getByLabel(`Chapter ${chapters}`, { exact: true })).toBeVisible();
    } finally { await fresh.close(); }
    expect((await book.saved())?.defence?.planConfirmed).toBe(false);
  });
}

test("leaving the guide before debounce preserves edits across tab and route navigation", async ({ page }) => {
  const book = await createBook(page);
  await pauseDebounce(page);
  await contextField(page).fill("Keep this across navigation");
  await page.getByRole("button", { name: "Config", exact: true }).click();
  await expect(contextField(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Defence guide", exact: true }).click();
  await expect(contextField(page)).toHaveValue("Keep this across navigation");
  await page.goto("/dashboard/projects");
  await page.goto(book.url);
  await expect(contextField(page)).toHaveValue("Keep this across navigation");
  await page.clock.resume();
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value.context).toBe("Keep this across navigation");
});

test("two tabs synchronize saved plans and require review again after remote changes", async ({ page, context }) => {
  const book = await createBook(page);
  const other = await context.newPage();
  await other.goto(book.url);
  await expect(contextField(other)).toBeVisible();
  await methodField(page).fill("Initial method");
  await expect(methodField(other)).toHaveValue("Initial method");
  const reviewed = other.getByLabel("I have checked the plan and structure against the current university rules.");
  await reviewed.check();
  await expect(other.getByRole("button", { name: /^Confirm plan/ })).toBeEnabled();
  await methodField(page).fill("Revised method from first tab");
  await expect(methodField(other)).toHaveValue("Revised method from first tab");
  await expect(reviewed).not.toBeChecked();
  await expect(other.getByRole("button", { name: /^Confirm plan/ })).toBeDisabled();
  await other.reload();
  await expect(methodField(other)).toHaveValue("Revised method from first tab");
});

test("simultaneous tab edits preserve the losing draft instead of overwriting the winner", async ({ page, context }) => {
  const book = await createBook(page);
  const other = await context.newPage();await other.goto(book.url);
  await expect(contextField(other)).toBeVisible();
  // The clock belongs to the context, so both tabs remain dirty before saves start.
  await pauseDebounce(page);
  await contextField(page).fill("First tab work");
  await contextField(other).fill("Second tab work");
  await page.clock.resume();
  await expect.poll(async () => (await book.saved())?.proposalDraft?.version).toBe(1);
  const winningText = (await book.saved())!.proposalDraft!.value.context;
  const loser = winningText === "First tab work" ? other : page;
  const losingText = winningText === "First tab work" ? "Second tab work" : "First tab work";
  await expect(status(loser)).toContainText(/newer draft|Another session/);
  await expect(contextField(loser)).toHaveValue(losingText);
  await loser.reload();
  await expect(contextField(loser)).toHaveValue(losingText);
  await expect(status(loser)).toContainText("newer draft");
  expect((await book.saved())!.proposalDraft!.value.context).toBe(winningText);
});

test("offline edits remain recoverable and sync after reconnection", async ({ page, context }) => {
  const setOffline = await controlOfflineNetwork(context);
  const book = await createBook(page);
  await contextField(page).fill("Online baseline");
  await expect(status(page)).toHaveText("Draft saved to project.");
  await setOffline(true);
  try {
    await contextField(page).fill("Edited while offline");
    await methodField(page).fill("Offline method");
    await expect(status(page)).toContainText("Saving draft");
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage)
      .filter(k => k.startsWith("proposal-draft:v1:"))
      .some(k => localStorage.getItem(k)?.includes("Offline method")))).toBe(true);
    // Stay offline beyond the 500ms debounce so this exercises a queued
    // mutation reconnecting, rather than merely typing before a save starts.
    await page.waitForTimeout(1000);
    expect((await book.saved())!.proposalDraft!.value.context).toBe("Online baseline");
  } finally { await setOffline(false); }
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value.methodology).toBe("Offline method");
  await expect(status(page)).toHaveText("Draft saved to project.");
  await page.reload();
  await expect(contextField(page)).toHaveValue("Edited while offline");
  await expect(methodField(page)).toHaveValue("Offline method");
});


test("navigation during an offline pending save preserves newer recovery and resolves the conflict", async ({ page, context }) => {
  const setOffline = await controlOfflineNetwork(context);
  const book = await createBook(page);
  await contextField(page).fill("Online baseline");
  await expect(status(page)).toHaveText("Draft saved to project.");
  const activeRecovery = () => page.evaluate(() => {
    const base = Object.keys(sessionStorage).find(k => k.startsWith("proposal-draft:v1:"))!;
    const key = sessionStorage.getItem(base)!;
    return { key, value: localStorage.getItem(key) };
  });
  await setOffline(true);
  let newerKey = "";
  try {
    await contextField(page).fill("Older pending save");
    await page.waitForTimeout(1000); // mutation is queued, beyond the 500ms debounce
    const older = await activeRecovery();
    await page.getByRole("button", { name: "Config", exact: true }).click();
    await expect(contextField(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Defence guide", exact: true }).click();
    await expect(contextField(page)).toHaveValue("Older pending save");
    await contextField(page).fill("Newer work after reopening");
    await methodField(page).fill("Newer methodology");
    await page.waitForTimeout(1000);
    const newer = await activeRecovery();
    newerKey = newer.key;
    expect(newerKey).not.toBe(older.key);
    expect(newer.value).toContain("Newer methodology");
    expect((await book.saved())!.proposalDraft!.value.context).toBe("Online baseline");
  } finally { await setOffline(false); }
  // The old editor's queued write wins its version. The reopened editor must
  // retain its newer work and require explicit conflict resolution.
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value.context).toBe("Older pending save");
  await expect(status(page)).toContainText(/newer draft|Another session/);
  expect((await activeRecovery()).key).toBe(newerKey);
  expect((await activeRecovery()).value).toContain("Newer methodology");
  await page.reload();
  await expect(contextField(page)).toHaveValue("Newer work after reopening");
  await expect(methodField(page)).toHaveValue("Newer methodology");
  await expect(status(page)).toContainText("newer draft");
  // Preserve the edits before explicitly loading the latest version, as the UI instructs.
  const contextText = await contextField(page).inputValue();
  const methodText = await methodField(page).inputValue();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: /Load saved draft/ }).click();
  await expect(contextField(page)).toHaveValue("Older pending save");
  await contextField(page).fill(contextText);
  await methodField(page).fill(methodText);
  await expect(status(page)).toHaveText("Draft saved to project.");
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value.methodology).toBe(methodText);
  await page.reload();
  await expect(contextField(page)).toHaveValue(contextText);
  await expect(methodField(page)).toHaveValue(methodText);
});

test("generated suggestions and every edited plan field survive server-only resume", async ({ page, browser }) => {
  const book = await createBook(page, 7);
  // Enable the paid proposal action through the normal admin API. The student
  // remains a fresh non-admin account, and this test can run on its own.
  const adminContext = await browser.newContext({ baseURL: "http://localhost:3100" });
  try {
    const adminPage = await adminContext.newPage();
    await signInOrUp(adminPage, "e2e-admin@example.test");
    const admin = await convexAs(adminPage);
    const student = await book.client.query(api.users.currentUser, {});
    await admin.mutation(api.admin.setUserPlan, { userId: student!._id, planKey: "academic" });
  } finally { await adminContext.close(); }
  await contextField(page).fill("Use accessible published evidence");
  await page.getByRole("button", { name: "Help me develop my proposal" }).click();
  const apply = page.getByRole("button", { name: "Use suggestion in editable plan fields" });
  await expect(apply).toBeEnabled();
  await expect(status(page)).toHaveText("Draft saved to project.");
  const suggestion = (await book.saved())!.proposalDraft!.value.suggestion!;
  // Keep at least two generated pairs so dropping a non-first pair is observable.
  expect(suggestion.proposal.objectives.length).toBeGreaterThanOrEqual(2);
  expect(suggestion.proposal.questions).toHaveLength(suggestion.proposal.objectives.length);
  const generatedPairs = suggestion.proposal.objectives.map((objective, i) => ({
    objective, question: suggestion.proposal.questions[i],
  }));
  // This expectation is independent of the draft returned after applying/saving.
  const expected = {
    context: "Use accessible published evidence",
    studyType: "literature",
    methodology: "Student's evidence synthesis method",
    suggestion,
    pairs: [
      { objective: "Student's revised objective", question: "Student's revised question?" },
      ...generatedPairs.slice(1),
      { objective: "Additional objective", question: "Additional question?" },
    ],
    chapterTitles: Array.from({ length: 7 }, (_, i) => `Custom chapter ${i + 1}`),
  };
  await page.reload();
  await expect(apply).toBeEnabled();
  for (const text of [...suggestion.proposal.objectives, ...suggestion.proposal.assumptions, ...suggestion.proposal.nextSteps]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await apply.click();
  const objectives = (p: Page) => p.getByRole("textbox", { name: "Objective", exact: true });
  const questions = (p: Page) => p.getByRole("textbox", { name: "Matching research question", exact: true });
  await expect(objectives(page)).toHaveCount(generatedPairs.length);
  await expect(questions(page)).toHaveCount(generatedPairs.length);
  for (let i = 0; i < generatedPairs.length; i++) {
    await expect(objectives(page).nth(i)).toHaveValue(generatedPairs[i].objective);
    await expect(questions(page).nth(i)).toHaveValue(generatedPairs[i].question);
  }
  await expect(methodField(page)).toHaveValue(suggestion.proposal.methodology);
  await objectives(page).first().fill("Student's revised objective");
  await questions(page).first().fill("Student's revised question?");
  await page.getByRole("button", { name: "Add objective and question" }).click();
  await objectives(page).last().fill("Additional objective");
  await questions(page).last().fill("Additional question?");
  await methodField(page).fill("Student's evidence synthesis method");
  await page.getByRole("combobox", { name: /^Study approach/ }).selectOption("literature");
  for (let chapter = 1; chapter <= 7; chapter++) {
    await page.getByRole("textbox", { name: `Chapter ${chapter}`, exact: true }).fill(`Custom chapter ${chapter}`);
  }
  await expect(apply).toBeDisabled();
  await expect(page.getByRole("alert").filter({ hasText: "Generate a fresh suggestion" })).toBeVisible();
  await expect(status(page)).toHaveText("Draft saved to project.");
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value).toMatchObject(expected);
  // Exact array equality also catches missing, duplicated, reordered or mismatched pairs.
  expect((await book.saved())!.proposalDraft!.value.pairs).toEqual(expected.pairs);
  const auth = await page.context().storageState();
  for (const origin of auth.origins) origin.localStorage = origin.localStorage.filter(entry => !entry.name.startsWith("proposal-draft:"));
  const fresh = await browser.newContext({ storageState: auth });
  try {
    const resumed = await fresh.newPage();
    expect(resumed.viewportSize()).toEqual(page.viewportSize());
    await resumed.goto(book.url);
    await expect(contextField(resumed)).toHaveValue(expected.context);
    await expect(methodField(resumed)).toHaveValue(expected.methodology);
    await expect(resumed.getByRole("combobox", { name: /^Study approach/ })).toHaveValue(expected.studyType);
    await expect(objectives(resumed)).toHaveCount(expected.pairs.length);
    await expect(questions(resumed)).toHaveCount(expected.pairs.length);
    for (let i = 0; i < expected.pairs.length; i++) {
      await expect(objectives(resumed).nth(i)).toHaveValue(expected.pairs[i].objective);
      await expect(questions(resumed).nth(i)).toHaveValue(expected.pairs[i].question);
    }
    for (let i = 0; i < 7; i++) await expect(resumed.getByRole("textbox", { name: `Chapter ${i + 1}`, exact: true })).toHaveValue(expected.chapterTitles[i]);
    await expect(resumed.getByRole("button", { name: "Use suggestion in editable plan fields" })).toBeDisabled();
    await expect(resumed.getByText(suggestion.proposal.assumptions[0], { exact: true })).toBeVisible();
    await expect(resumed.getByLabel("I have checked the plan and structure against the current university rules.")).not.toBeChecked();
    expect((await book.saved())!.defence!.planConfirmed).toBe(false);
  } finally { await fresh.close(); }
});

test("opening another recovery copy preserves current work and honors cancellation", async ({ page, context }) => {
  // Two complete forms, three confirmation dialogs and two reloads can exceed
  // 90s on mobile WebKit. Keep individual assertion timeouts unchanged.
  test.setTimeout(120_000);
  const book = await createBook(page);
  await contextField(page).fill("Saved baseline");
  await expect(status(page)).toHaveText("Draft saved to project.");
  const other = await context.newPage();
  await other.goto(book.url);
  await expect(contextField(other)).toHaveValue("Saved baseline");
  await pauseDebounce(page);
  const draft = (label: string, studyType: "empirical" | "literature") => ({
    context: label, studyType, methodology: `${label} methodology`,
    pairs: [1, 2].map(i => ({ objective: `${label} objective ${i}`, question: `${label} question ${i}?` })),
    chapterTitles: Array.from({ length: 5 }, (_, i) => `${label} chapter ${i + 1}`),
  });
  const first = draft("Recovery from first tab", "literature");
  const second = draft("Keep current tab work", "empirical");
  const objectives = (p: Page) => p.getByRole("textbox", { name: "Objective", exact: true });
  const questions = (p: Page) => p.getByRole("textbox", { name: "Matching research question", exact: true });
  async function fillDraft(p: Page, value: ReturnType<typeof draft>) {
    await contextField(p).fill(value.context);
    await methodField(p).fill(value.methodology);
    await p.getByRole("combobox", { name: /^Study approach/ }).selectOption(value.studyType);
    await p.getByRole("button", { name: "Add objective and question" }).click();
    for (let i = 0; i < value.pairs.length; i++) {
      await objectives(p).nth(i).fill(value.pairs[i].objective);
      await questions(p).nth(i).fill(value.pairs[i].question);
    }
    for (let i = 0; i < value.chapterTitles.length; i++)
      await p.getByRole("textbox", { name: `Chapter ${i + 1}`, exact: true }).fill(value.chapterTitles[i]);
  }
  async function expectDraft(p: Page, value: ReturnType<typeof draft>) {
    await expect(contextField(p)).toHaveValue(value.context);
    await expect(methodField(p)).toHaveValue(value.methodology);
    await expect(p.getByRole("combobox", { name: /^Study approach/ })).toHaveValue(value.studyType);
    await expect(objectives(p)).toHaveCount(value.pairs.length);
    await expect(questions(p)).toHaveCount(value.pairs.length);
    for (let i = 0; i < value.pairs.length; i++) {
      await expect(objectives(p).nth(i)).toHaveValue(value.pairs[i].objective);
      await expect(questions(p).nth(i)).toHaveValue(value.pairs[i].question);
    }
    for (let i = 0; i < value.chapterTitles.length; i++)
      await expect(p.getByRole("textbox", { name: `Chapter ${i + 1}`, exact: true })).toHaveValue(value.chapterTitles[i]);
  }
  const recoveryButton = (label: string) => other.getByText(new RegExp(`^Copy [0-9]+: ${label}$`))
    .locator("..").getByRole("button", { name: "Open recovery" });
  async function openRecoveries() {
    const summary = other.getByText(/^Other browser recovery copies/);
    // Avoid smooth scrolling under the sticky header while the clock is paused.
    await summary.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await summary.click();
    await expect(summary.locator("..")).toHaveAttribute("open", "");
  }
  await fillDraft(page, first);
  await fillDraft(other, second);
  await openRecoveries();
  other.once("dialog", dialog => dialog.dismiss());
  await recoveryButton(first.context).click();
  await expectDraft(other, second);
  other.once("dialog", dialog => dialog.accept());
  await recoveryButton(first.context).click();
  await expectDraft(other, first);
  // Reopen the preserved copy, not just its preview label. Both directions
  // must restore every field before either draft reaches the server.
  await openRecoveries();
  other.once("dialog", dialog => dialog.accept());
  await recoveryButton(second.context).click();
  await expectDraft(other, second);
  await other.reload();
  await expectDraft(other, second);
  expect((await book.saved())!.proposalDraft!.value.context).toBe("Saved baseline");
  await page.close();
  await other.clock.resume();
  await expect(status(other)).toHaveText("Draft saved to project.");
  await expect.poll(async () => (await book.saved())?.proposalDraft?.value).toMatchObject(second);
  expect((await book.saved())!.proposalDraft!.value.pairs).toEqual(second.pairs);
  await other.reload();
  await expectDraft(other, second);
});

test("native storage quota exhaustion warns without losing readable recovery or current edits", async ({ page }) => {
  const book = await createBook(page);
  await contextField(page).fill("Server baseline before quota");
  await expect(status(page)).toHaveText("Draft saved to project.");
  await pauseDebounce(page);
  await contextField(page).fill("Readable recovery before quota");
  const paddingKey = "e2e-quota-padding";
  try {
    const exhausted = await page.evaluate(key => {
      // Find the largest value this browser accepts, without replacing or
      // clearing any application storage. Failed writes retain the prior value.
      let low = 0, high = 32 * 1024 * 1024, quotaErrors = 0;
      while (low <= high) {
        const size = Math.floor((low + high) / 2);
        try { localStorage.setItem(key, "x".repeat(size)); low = size + 1; }
        catch (error) {
          if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") throw error;
          quotaErrors++; high = size - 1;
        }
      }
      return quotaErrors > 0;
    }, paddingKey);
    expect(exhausted).toBe(true);
    await page.reload();
    await expect(contextField(page)).toHaveValue("Readable recovery before quota");
    await contextField(page).fill("Newest work while storage is full");
    await methodField(page).fill("Method edited after quota exhaustion");
    await expect(status(page)).toContainText("Browser recovery is unavailable");
    await expect(methodField(page)).toHaveValue("Method edited after quota exhaustion");
    expect((await book.saved())!.proposalDraft!.value.context).toBe("Server baseline before quota");
    expect(await page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith("proposal-draft:v1:"))
      .some(key => localStorage.getItem(key)?.includes("Readable recovery before quota")))).toBe(true);
    // Storage must remain exhausted until the server acknowledges the edits.
    // A cache-write failure must never prevent the independent server save.
    await page.clock.resume();
    await expect(status(page)).toHaveText("Draft saved to project.");
    await expect.poll(async () => (await book.saved())?.proposalDraft?.value).toMatchObject({
      context: "Newest work while storage is full", methodology: "Method edited after quota exhaustion",
    });
    expect(await page.evaluate(key => {
      const padding = localStorage.getItem(key);
      if (!padding) throw new Error("Quota padding disappeared before server save");
      try { localStorage.setItem(key, padding + "x"); return false; }
      catch (error) {
        if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") throw error;
        return true;
      }
    }, paddingKey)).toBe(true);
    await page.reload();
    await expect(contextField(page)).toHaveValue("Newest work while storage is full");
    await expect(methodField(page)).toHaveValue("Method edited after quota exhaustion");
  } finally { await page.evaluate(key => localStorage.removeItem(key), paddingKey); }
});


test("sign-up controls wait for hydration before accepting student input", async ({ page, browser }) => {
  const noScript = await browser.newContext({ javaScriptEnabled: false, baseURL: "http://localhost:3100" });
  try {
    const serverPage = await noScript.newPage();
    await serverPage.goto("/auth/sign-up");
    await expect(serverPage.getByLabel("Full name")).toBeDisabled();
    await expect(serverPage.getByRole("button", { name: "Create account" })).toBeDisabled();
  } finally { await noScript.close(); }
  await page.goto("/auth/sign-up");
  const name = page.getByLabel("Full name");
  await expect(name).toBeEnabled();
  await name.fill("Hydration Test Student");
  await page.getByLabel("Email address").fill("hydration@example.test");
  await expect(name).toHaveValue("Hydration Test Student");
});
