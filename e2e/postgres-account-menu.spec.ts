import {test,expect} from './postgres-fixtures';

test.afterEach(async({page,browserName})=>{if(browserName==='firefox')await page.goto('about:blank');});

for(const viewport of [{width:320,height:740},{width:768,height:1024},{width:1440,height:900},{width:667,height:375}]){
  test(`account language menu fits ${viewport.width}x${viewport.height} and preserves the current route`,async({page},testInfo)=>{
    await page.setViewportSize(viewport);
    const login=await page.request.post('/api/postgres/auth/sign-in/email',{headers:{origin:'http://localhost:3200'},data:{email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'}});
    expect(login.ok()).toBe(true);
    await page.goto('/en/dashboard/settings?tab=account#profile');
    await expect(page.getByRole('heading',{name:'Your account',exact:true})).toBeVisible();
    await expect(page.locator('header select')).toHaveCount(0);
    if(viewport.width<768)await page.locator('[data-slot="sidebar-trigger"]').click();
    const account=page.getByRole('button',{name:'Account menu',exact:true});
    // The fixed account footer must stay onscreen before interaction; allowing
    // an overflowing anchor also sends its portaled dropdown out of bounds.
    await expect(async()=>{
      const bounds=await account.boundingBox();expect(bounds).not.toBeNull();
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height);
    }).toPass({timeout:10000});
    await account.click();
    const menu=page.getByRole('menu');
    await expect(menu.getByRole('menuitemradio',{name:'English',exact:true})).toHaveAttribute('aria-checked','true');
    // Wait for Radix positioning and the opening animation, then require the
    // whole scroll container to fit even in a short landscape viewport.
    await expect(async()=>{
      const bounds=await menu.boundingBox();expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(viewport.width);
      expect(bounds!.y).toBeGreaterThanOrEqual(0);expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height);
    }).toPass({timeout:10000});
    const lastItem=menu.getByRole('menuitem',{name:'Sign out',exact:true});
    await lastItem.scrollIntoViewIfNeeded();
    const lastBounds=await lastItem.boundingBox();
    expect(lastBounds).not.toBeNull();
    expect(lastBounds!.y).toBeGreaterThanOrEqual(0);
    expect(lastBounds!.y+lastBounds!.height).toBeLessThanOrEqual(viewport.height);
    await page.screenshot({path:testInfo.outputPath('account-language.png')});
    await menu.getByRole('menuitemradio',{name:'Soomaali',exact:true}).click();
    await expect(page).toHaveURL(/\/so\/dashboard\/settings\?tab=account#profile$/);
    if(viewport.width<768)await page.locator('[data-slot="sidebar-trigger"]').click();
    const translatedAccount=page.getByRole('button',{name:'Liiska akoonka',exact:true});
    await expect(async()=>{
      const bounds=await translatedAccount.boundingBox();expect(bounds).not.toBeNull();
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height);
    }).toPass({timeout:10000});
    await translatedAccount.click({timeout:10000});
    await expect(page.getByRole('menuitemradio',{name:'Soomaali',exact:true})).toHaveAttribute('aria-checked','true');
    await page.getByRole('menuitemradio',{name:'English',exact:true}).click();
    await expect(page).toHaveURL(/\/en\/dashboard\/settings\?tab=account#profile$/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
