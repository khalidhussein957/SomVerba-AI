import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:3000/',{waitUntil:'networkidle'});
  const demo = page.locator('[data-demo="Paper search"]');
  await demo.scrollIntoViewIfNeeded();
  await expect(demo).toHaveAttribute('data-step','1',{timeout:6000});
  await demo.getByRole('button',{name:'Pause Paper search demo'}).click();
  const step = await demo.getAttribute('data-step');
  await page.waitForTimeout(2200);
  await expect(demo).toHaveAttribute('data-step',step);
  await demo.getByRole('button',{name:'Play Paper search demo'}).click();
  await page.locator('h1').scrollIntoViewIfNeeded();
  await expect(demo).toHaveAttribute('data-running','false');
  await page.waitForTimeout(2200);
  await expect(demo).toHaveAttribute('data-step',step);
  await page.emulateMedia({reducedMotion:'reduce'});
  await demo.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2200);
  await expect(demo).toHaveAttribute('data-step',step);
  await demo.getByRole('button',{name:'Next step in Paper search demo'}).click();
  await expect(demo).toHaveAttribute('data-step',String(Number(step)+1));
  console.log('PASS: autoplay, pause, offscreen pause, reduced motion and manual steps.');
} finally { await browser.close(); }
