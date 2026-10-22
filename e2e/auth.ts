import { expect, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
const CONVEX_URL = "http://127.0.0.1:3210";
const PASSWORD = "E2e-Password-1!";
const digits = () => String(Math.floor(1e8 + Math.random() * 9e8));

/**
 * Submit an auth form. Convex Auth hashes passwords inside a mutation,
 * which on a busy laptop can overrun the local backend's 1s limit and
 * surface as "Could not sign in / create your account": resubmit on
 * that error rather than waiting out the whole test.
 */
async function submitAuth(page: Page, button: string, extra?: string) {
  const serverError = page.getByText(/^Could not (sign in|create your account)/);
  for (let attempt = 1; ; attempt++) {
    await page.getByRole("button", { name: button }).click();
    const outcome = await Promise.race([
      page.waitForURL(/\/(dashboard|admin)/).then(() => "in" as const),
      serverError.first().waitFor().then(() => "retry" as const),
      ...(extra ? [page.getByText(extra).waitFor().then(() => "other" as const)] : []),
    ]);
    if (outcome !== "retry" || attempt === 3) return outcome;
    await serverError.first().waitFor({ state: "hidden" });
  }
}

export async function signUp(page: Page, email: string, name = "E2E Tester") {
  await page.goto("/auth/sign-up");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Phone number" }).fill(digits());
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  expect(await submitAuth(page, "Create account")).toBe("in");
}

/** For the fixed-email admin, which persists across runs: sign in, and
 *  sign up only the first time. */
export async function signInOrUp(page: Page, email: string) {
  await page.goto("/auth/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  const outcome = await submitAuth(page, "Sign in", "Wrong email or password.");
  if (outcome === "other") await signUp(page, email);
  else expect(outcome).toBe("in");
}

/** A Convex client acting as the page's signed-in user. */
export async function convexAs(page: Page) {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("__convexAuthJWT"),
    );
    return key ? localStorage.getItem(key) : null;
  });
  const convex = new ConvexHttpClient(CONVEX_URL);
  convex.setAuth(token!);
  return convex;
}
