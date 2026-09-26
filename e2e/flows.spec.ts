import { expect, type Page, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

// The two core product flows, end to end against the local test
// backend (see playwright.config.ts): real UI, real Convex functions,
// fake AI (AI_FAKE) and no email verification (E2E_TEST).

const CONVEX_URL = "http://127.0.0.1:3210";
const PASSWORD = "E2e-Password-1!";
const digits = () => String(Math.floor(1e8 + Math.random() * 9e8));

async function signUpOrIn(page: Page, email: string) {
  await page.goto("/auth/sign-up");
  await page.getByLabel("Full name").fill("E2E Tester");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Phone number" }).fill(digits());
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  const outcome = await Promise.race([
    page.waitForURL(/\/(dashboard|admin)/).then(() => "in" as const),
    page.getByText(/already exists/i).waitFor().then(() => "exists" as const),
  ]);
  if (outcome === "exists") {
    // Fixed-email users (the admin) persist across runs: sign in.
    await page.goto("/auth/sign-in");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/(dashboard|admin)/);
  }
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

const tool = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Editor tools" }).getByRole("button", {
    name,
    exact: true,
  });

test("writing: rewrite with AI, accept, mark a claim", async ({ page }) => {
  await signUpOrIn(page, `writer-${digits()}@example.test`);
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
  await signUpOrIn(page, "e2e-admin@example.test");
  const editor = await newDocument(page, "Regular sleep improves memory.");

  await page.keyboard.press("Control+A");
  await tool(page, "Claims").click();
  await page.getByRole("button", { name: "Mark selection as claim" }).click();
  await expect(page.getByText("1 claim · 1 unsupported")).toBeVisible();

  // Seed a source + paid plan through the app's own public API, as the
  // signed-in user (there's no manual-source page yet).
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("__convexAuthJWT"),
    );
    return key ? localStorage.getItem(key) : null;
  });
  const convex = new ConvexHttpClient(CONVEX_URL);
  convex.setAuth(token!);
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
