import {chromium, expect} from "@playwright/test";
import {mkdirSync} from "node:fs";

const origin = process.env.HEADER_REVIEW_URL ?? "http://127.0.0.1:3000";
if (!["127.0.0.1", "localhost"].includes(new URL(origin).hostname)) throw Error("Use a local server");
const output = process.env.HEADER_SCREENSHOT_DIR ?? "apps/website/.next/header-review";
mkdirSync(output, {recursive: true});
const browser = await chromium.launch({channel: "msedge", headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: "reduce"});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const header = page.locator("header");
  await page.goto(`${origin}/en`, {waitUntil: "networkidle"});
  await page.evaluate(() => document.fonts.ready);
  await expect(header.getByRole("navigation").getByRole("link")).toHaveCount(5);
  await expect(header.getByRole("link", {name: "Contact", exact: true})).toHaveAttribute("href", /\/en\/contact$/);
  await expect(header.getByRole("link", {name: "Get started", exact: true}).filter({visible: true})).toHaveAttribute("href", /\/en\/auth\/sign-up$/);
  await page.screenshot({path: `${output}/after-desktop.png`, clip: {x: 0, y: 0, width: 1440, height: 260}, animations: "disabled"});
  await page.locator("#research-prompt").fill("Help me explain my research question.");
  const start = header.getByRole("link", {name: "Get started", exact: true}).filter({visible: true});
  await start.evaluate(node => node.addEventListener("click", event => event.preventDefault(), {once: true}));
  await start.click();
  expect(await page.evaluate(() => sessionStorage.getItem("somverba:landing-draft:v1"))).toBe("Help me explain my research question.");

  for (const width of [1100, 1024, 768, 390, 320]) {
    await page.setViewportSize({width, height: 844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const nav = header.getByRole("navigation");
    if (width >= 1100) {
      const box = await nav.boundingBox();
      const actions = await nav.evaluate(node => node.nextElementSibling.getBoundingClientRect().left);
      expect(box.x + box.width).toBeLessThanOrEqual(actions);
    } else {
      await expect(header.getByRole("button", {name: "Open navigation"})).toBeVisible();
      await expect(header.getByRole("link", {name: "Get started", exact: true}).filter({visible: true})).toBeVisible();
    }
  }
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: `${output}/after-mobile.png`, animations: "disabled"});
  const menu = header.getByRole("button", {name: "Open navigation"});
  await menu.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", {name: "Contact", exact: true})).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page.screenshot({path: `${output}/after-mobile-menu.png`, animations: "disabled"});
  await dialog.getByRole("link", {name: "Pricing", exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#pricing$/);
  await expect.poll(() => page.locator("#pricing").evaluate(node => Math.round(node.getBoundingClientRect().top))).toBeGreaterThanOrEqual(72);
  await header.getByRole("link", {name: "SomVerba AI home"}).click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await menu.click();
  await dialog.getByRole("combobox", {name: "Choose language"}).selectOption("so");
  await expect(page).toHaveURL(/\/so(?:#.*)?$/);
  await expect(header.getByRole("link", {name: "Bilow", exact: true}).filter({visible: true})).toBeVisible();
  await header.getByRole("button", {name: "Fur hagidda"}).click();
  await expect(dialog.getByRole("link", {name: "Astaamaha", exact: true})).toBeVisible();
  await expect(dialog.getByRole("link", {name: "Nala soo xiriir", exact: true})).toHaveAttribute("href", /\/so\/contact$/);
  await page.screenshot({path: `${output}/after-somali-menu.png`, animations: "disabled"});
  await page.setViewportSize({width: 1100, height: 900});
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto(`${origin}/en/about`, {waitUntil: "networkidle"});
  await expect(header.getByRole("link", {name: "About", exact: true})).toHaveAttribute("aria-current", "page");
  await expect(header.getByRole("link", {name: "Features", exact: true})).toHaveAttribute("href", /\/en\/?#writing-tools$/);
  expect(errors).toEqual([]);
  console.log("PASS: desktop/mobile navigation, draft preservation, focus and Escape, anchor offsets, English/Soomaali, resize and shared About header.");
} finally {await browser.close();}
