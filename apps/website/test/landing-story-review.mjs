import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage({reducedMotion:'reduce'});
  await page.goto('http://localhost:3000/',{waitUntil:'networkidle'});
  await page.addStyleTag({content:'nextjs-portal{display:none}'});
  await expect(page.locator('.sv-tool-details article')).toHaveCount(4);
  await expect(page.locator('.sv-start-story li')).toHaveCount(3);
  await expect(page.locator('.sv-use-story dt')).toHaveCount(3);
  await page.getByRole('link',{name:'Start your draft',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'What would you like help with?'})).toBeInViewport();
  for(const [name,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    for(const section of ['workspace','tools','closing']){
      const element=page.locator('.sv-'+section+'-story');
      await element.scrollIntoViewIfNeeded();
      await element.screenshot({path:process.env.LANDING_SCREENSHOT_DIR+'/'+section+'-'+name+'.png'});
    }
  }
  console.log('PASS: product details, workflow steps, use cases, composer links and responsive sections.');
} finally {await browser.close();}
