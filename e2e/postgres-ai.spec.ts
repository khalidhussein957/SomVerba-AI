import {openSubscription} from './app-navigation';
import {test,expect,type Page} from './postgres-fixtures';

async function login(page:Page){
 const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
 await page.context().setExtraHTTPHeaders({'x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`});
 await page.goto('/auth/sign-in');await page.getByLabel('Email address',{exact:true}).fill('postgres-e2e-0@example.test');
 await page.getByLabel('Password',{exact:true}).fill('Postgres-e2e-password-123!');await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page).toHaveURL(/\/dashboard/);
}

test('assistant conversations survive refresh and unavailable AI can be retried without losing unsent text',async({page})=>{
 await login(page);const title=`Persistent conversation ${crypto.randomUUID()}`;
 const created=await page.request.post('/api/postgres/ai/conversations',{headers:{Origin:new URL(page.url()).origin},data:{requestId:crypto.randomUUID(),title}});expect(created.ok()).toBe(true);
 await page.goto('/dashboard/ai-assistant');await page.getByRole('button',{name:'Chat history',exact:true}).click();await page.getByRole('button',{name:new RegExp(title)}).click();
 // Simulate an upstream setup error at the HTTP seam; server-side refund and
 // provider fallback behavior have separate real PostgreSQL integration tests.
 let attempts=0;await page.route('**/api/postgres/ai/stream',async route=>{attempts++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'AI provider is not configured. Please try again later.'})});});
 const composer=page.getByPlaceholder('Ask me anything about your writing…');await composer.fill('Keep my unsent question');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByRole('main').getByText('AI provider is not configured. Please try again later.',{exact:true})).toBeVisible();await expect(composer).toHaveValue('Keep my unsent question');
 await page.getByRole('button',{name:'Send',exact:true}).click();await expect.poll(()=>attempts).toBe(2);await expect(composer).toHaveValue('Keep my unsent question');
 await page.reload();await page.getByRole('button',{name:'Chat history',exact:true}).click();await page.getByRole('button',{name:new RegExp(title)}).click();await expect(composer).toBeVisible();
 await page.getByRole('button',{name:'Chat history',exact:true}).click();
 const row=page.locator('li').filter({has:page.getByRole('button',{name:new RegExp(title)})});
 // WebKit does not always focus buttons on pointer activation. Establish the
 // opener explicitly so this assertion tests restoration of a known focus.
 await row.getByRole('button',{name:'Delete conversation'}).focus();
 await row.getByRole('button',{name:'Delete conversation'}).click();
 const confirmation=page.getByRole('dialog',{name:'Confirm action',exact:true});
 await expect(confirmation).toContainText('Delete this conversation?');
 await expect(confirmation.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();
 await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(confirmation).toHaveCount(0);
 await expect(row).toBeVisible();
 await expect(row.getByRole('button',{name:'Delete conversation'})).toBeFocused();
 await row.getByRole('button',{name:'Delete conversation'}).click();
 await expect(confirmation.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(confirmation).toHaveCount(0);
 await expect(row).toBeVisible();
 await row.getByRole('button',{name:'Delete conversation'}).click();
 await confirmation.getByRole('button',{name:'Confirm',exact:true}).click();
 await expect(page.getByRole('button',{name:new RegExp(title)})).toHaveCount(0);
});

test('subscription and credits load from PostgreSQL while ordinary users cannot access administration',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await login(page);await openSubscription(page);
 await expect(page.getByRole('heading',{name:'Plans & billing',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Checkout not configured'}).first()).toBeVisible();
 await page.getByRole('link',{name:'Usage',exact:true}).last().click();
 await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toBeVisible();
 const access=await page.request.get('/api/postgres/admin/access');expect(await access.json()).toEqual({isAdmin:false});
 const stats=await page.request.get('/api/postgres/admin/stats');expect(stats.status()).toBe(403);
 const adminPage=await page.context().newPage();adminPage.on('pageerror',error=>errors.push(error.message));try{await adminPage.goto('/admin');await expect(adminPage.getByRole('heading',{name:'Admin only',exact:true})).toBeVisible();expect(errors).toEqual([]);}finally{await adminPage.close();}
});
