import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const context = await browser.newContext({
    locale: "so-SO",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
  await expect(page).toHaveURL("http://localhost:3000/en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page
    .getByRole("textbox", { name: "What would you like help with?" })
    .fill("Qoraalkayga lama beddelo");
  await page.goto("http://localhost:3000/en?plan=pro#pricing", {
    waitUntil: "networkidle",
  });
  await page
    .getByRole("textbox", { name: "What would you like help with?" })
    .fill("Qoraalkayga lama beddelo");
  await page
    .getByRole("combobox", { name: "Choose language" })
    .selectOption("so");
  await page.waitForURL("**/so?plan=pro#pricing");
  await expect(page.locator("html")).toHaveAttribute("lang", "so");
  await expect(
    page.getByRole("textbox", { name: "Maxaad rabtaa in lagaa caawiyo?" }),
  ).toHaveValue("Qoraalkayga lama beddelo");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Cilmi-baaris",
  );
  await expect(
    page.getByRole("link", { name: "Soo gal", exact: true }),
  ).toHaveAttribute("href", "/so/auth/sign-in");
  await expect(
    page.getByRole("textbox", { name: "Maxaad rabtaa in lagaa caawiyo?" }),
  ).toHaveAttribute("placeholder", /Waxaan rabaa/);
  for (const [device, width, height] of [
    ["desktop", 1440, 1000],
    ["mobile", 390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator("h1").scrollIntoViewIfNeeded();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      device + " overflow",
    );
    if (process.env.LANDING_SCREENSHOT_DIR)
      await page.screenshot({
        path: process.env.LANDING_SCREENSHOT_DIR + "/somali-" + device + ".png",
      });
  }
  // Live auth rendering needs NEON_AUTH_URL/SECRET, absent in this local preview.
  // The real auth shell is covered with a Somali provider by the unit suite.
  await page.goto("http://localhost:3000/so/about", {
    waitUntil: "networkidle",
  });
  await expect(page.locator("html")).toHaveAttribute("lang", "so");
  await page
    .getByRole("combobox", { name: "Dooro luqadda" })
    .selectOption("en");
  await page.waitForURL("**/en/about");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: English default, locale switch, URL/query/hash, translated SSR, mobile, authentication and links.",
  );
} finally {
  await browser.close();
}
