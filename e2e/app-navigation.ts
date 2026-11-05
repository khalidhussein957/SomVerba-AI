import {expect,type Page} from '@playwright/test';
async function closeMobileSidebar(page:Page){
 const sidebar=page.locator('[data-sidebar="sidebar"][data-mobile="true"][role="dialog"]');
 if(!await sidebar.isVisible())return;
 // Wait for the account dropdown to finish closing before dismissing its
 // enclosing sheet. The sidebar deliberately hides its Close button visually.
 await expect(page.getByRole('menu')).toHaveCount(0);
 await sidebar.getByRole('button',{name:'Close',exact:true,includeHidden:true}).evaluate(button=>(button as HTMLButtonElement).click());
 await expect(sidebar).not.toBeVisible();
}
/** Use the application's Next Link, including its mobile sidebar. */
export async function clickAppLink(page:Page,path:string){
 const locale=new URL(page.url()).pathname.match(/^\/(en|so)(?:\/|$)/)?.[1]??'en';
 const target=/^\/(en|so)(?:\/|$)/.test(path)?path:`/${locale}${path}`;
 const link=page.locator(`a[href="${target}"]`).first();
 if(!await link.isVisible())await page.getByRole('button',{name:'Toggle Sidebar',exact:true}).first().click();
 await expect(link).toBeVisible();await link.click();await expect(page).toHaveURL(url=>url.pathname===target);await closeMobileSidebar(page);
}
export async function openSubscription(page:Page){
  await expect(page.getByRole('heading',{name:'What are you working on?',exact:true})).toBeVisible();
 const account=page.getByRole('button',{name:'Account menu',exact:true}).last();
 if(!await account.isVisible())await page.getByRole('button',{name:'Toggle Sidebar',exact:true}).first().click();
 await account.click();await page.getByRole('menuitem',{name:'Plans & billing',exact:true}).click();await expect(page).toHaveURL(/\/dashboard\/subscription$/);await closeMobileSidebar(page);
}
