import {test,expect,newClientContext} from './postgres-fixtures';

for(const viewport of [{width:1280,height:900},{width:320,height:740}]){
 test(`sign-out confirmation supports keyboard cancellation and clears its session at ${viewport.width}px`,async({browser,browserName})=>{
  const context=await newClientContext(browser,{baseURL:'http://localhost:3200',viewport});
  const page=await context.newPage();
  try{
   const login=await context.request.post('/api/postgres/auth/sign-in/email',{headers:{origin:'http://localhost:3200'},data:{email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'}});
   expect(login.ok()).toBe(true);
   await page.goto('/en/dashboard/settings');
   await expect(page.getByRole('heading',{name:'Your account',exact:true})).toBeVisible();
   if(viewport.width<768)await page.locator('[data-slot="sidebar-trigger"]').click();
   const account=page.getByRole('button',{name:'Account menu',exact:true});
   const dialog=page.getByRole('dialog',{name:'Sign out?',exact:true});
   const open=async()=>{
    await account.focus();await page.keyboard.press('Enter');
    const item=page.getByRole('menuitem',{name:'Sign out',exact:true});
    await item.focus();await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();await expect(dialog.getByRole('button',{name:'Stay signed in',exact:true})).toBeFocused();
    await expect(page.getByRole('menu')).toHaveCount(0);
   };
   await open();
   await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Sign out',exact:true})).toBeFocused();
   await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Stay signed in',exact:true})).toBeFocused();
   await page.keyboard.press('Enter');await expect(dialog).toHaveCount(0);await expect(account).toBeFocused();
   await open();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(account).toBeFocused();
   const before=await context.request.get('/api/postgres/auth/get-session');expect((await before.json())?.user).toBeTruthy();
   await open();await dialog.getByRole('button',{name:'Sign out',exact:true}).click();
   await expect(page).toHaveURL(/\/en\/?$/);
   const after=await context.request.get('/api/postgres/auth/get-session');expect(after.ok()).toBe(true);expect((await after.json())?.user??null).toBeNull();
  }finally{
   if(browserName==='firefox'){await page.goto('about:blank').catch(()=>{});await page.close({runBeforeUnload:false});}
   await context.close();
  }
 });
}
