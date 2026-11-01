import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

// Requires a running local website, without a database or live payment provider.
const url = new URL(process.env.LANDING_REVIEW_URL ?? "http://localhost:3000");
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw Error("Use a local preview for the landing review");
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL ?? "msedge",
});
const screenshots = process.env.LANDING_SCREENSHOT_DIR;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1050 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url.href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Research and writing,with a little help.",
  );
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeDisabled();
  // Hide development chrome only; no product UI is hidden in review captures.
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  for (const [name, width, height] of [
    ["desktop", 1440, 1050],
    ["mobile", 390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      name + " overflow",
    );
    if (screenshots)
      await page.screenshot({
        path: screenshots + "/landing-" + name + "-final.png",
        fullPage: true,
      });
  }
  if (screenshots) {
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.screenshot({ path: screenshots + "/landing-hero-final.png" });
  }
  const input = page.getByRole("textbox", {
    name: "What would you like help with?",
  });
  await page.getByRole("button", { name: /Try an example/ }).click();
  const original = await input.inputValue();
  assert.ok(original.includes("research proposal"));
  await page.getByRole("button", { name: "Research", exact: true }).click();
  assert.equal(await input.inputValue(), original);
  await page.getByRole("button", { name: /Try an example/ }).click();
  assert.ok((await input.inputValue()).includes("research question"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const name of [
    "Paper search",
    "Writing and citations",
    "Reports and AI",
    "Comments and review",
  ]) {
    const demo = page.locator(`[data-demo="${name}"]`);
    await demo.scrollIntoViewIfNeeded();
    await expect(demo).toHaveAttribute("data-step", "0");
    for (let index = 0; index < 3; index++)
      await demo
        .getByRole("button", { name: `Next step in ${name} demo` })
        .click();
    await expect(demo).toHaveAttribute("data-step", "3");
    if (name === "Writing and citations") {
      await expect(demo.locator(".sv-corrected")).toHaveText("uses");
      await demo.locator("select").selectOption("ieee");
      await expect(demo.locator(".sv-inline-citation")).toHaveText("[1]");
    }
    if (name === "Comments and review")
      await expect(demo.getByText("Resolved", { exact: true })).toBeVisible();
  }
  const search = page.locator('[data-demo="Paper search"]');
  await search.getByRole("button", { name: /Save BERT/ }).click();
  await expect(
    search.locator(".sv-result").nth(1).getByRole("button"),
  ).toHaveText("Saved");
  if (screenshots) {
    for (const [device, width, height] of [
      ["desktop", 1440, 1050],
      ["mobile", 390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      await page
        .locator(".sv-product-demos")
        .screenshot({
          path: screenshots + "/product-demos-" + device + ".png",
        });
    }
  }
  await page
    .locator("summary")
    .filter({ hasText: "What happens when I press Continue?" })
    .click();
  await expect(
    page.getByText(/Your text is saved in this browser tab/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Yearly", exact: true }).click();
  await expect(page.locator(".sv-plan-price").first()).toContainText("$120");
  assert.equal(await page.locator(".sv-plan").count(), 3);
  // Block site storage to prove submission keeps the visitor on the form.
  await page.evaluate(() => {
    window.__originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw Error("blocked");
    };
  });
  await input.fill("My research draft");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator(".sv-form-error")).toContainText(
    "Allow site storage",
  );
  assert.equal(new URL(page.url()).pathname, "/en");
  await page.evaluate(() => {
    Storage.prototype.setItem = window.__originalSet;
  });
  // The sign-in route is intercepted so this check never creates a session.
  await page.route("**/auth/sign-in?**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Sign-in handoff test</h1>",
    }),
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL("**/auth/sign-in?**");
  assert.equal(
    new URL(page.url()).searchParams.get("redirect"),
    "/en/dashboard/ai-assistant?from=landing",
  );
  assert.equal(
    await page.evaluate(() =>
      sessionStorage.getItem("somverba:landing-draft:v1"),
    ),
    "My research draft",
  );
  assert.equal(page.url().includes("My%20research"), false);
  assert.deepEqual(errors, []);
  await context.close();
  // Separate fixture verifies configured checkout links, not live payment availability.
  const configured = await browser.newPage();
  await configured.route("**/api/postgres/billing/plans", (route) =>
    route.fulfill({
      json: [
        {
          key: "free",
          displayName: "Free",
          priceMonthlyCents: 0,
          monthlyQuotaSmall: 50,
          monthlyQuotaLarge: 0,
        },
        {
          key: "pro",
          displayName: "Pro",
          priceMonthlyCents: 1200,
          priceYearlyCents: 12000,
          monthlyQuotaSmall: 500,
          monthlyQuotaLarge: 200,
          maxDocuments: 100,
          hasMonthlyCheckout: true,
          hasYearlyCheckout: true,
        },
      ],
    }),
  );
  await configured.goto(url.href, { waitUntil: "networkidle" });
  await expect(
    configured.getByRole("link", { name: "Choose Pro" }),
  ).toHaveAttribute("href", "/en/auth/sign-up?plan=pro&interval=month");
  await configured.getByRole("button", { name: "Yearly", exact: true }).click();
  await expect(
    configured.getByRole("link", { name: "Choose Pro" }),
  ).toHaveAttribute("href", "/en/auth/sign-up?plan=pro&interval=year");
  assert.equal(await configured.locator(".sv-plan").count(), 1);
  console.log(
    "PASS: desktop/mobile, fonts, task controls, previews, FAQ, pricing, blocked storage, draft handoff, and configured checkout links.",
  );
} finally {
  await browser.close();
}
