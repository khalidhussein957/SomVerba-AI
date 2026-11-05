import {newClientContext} from './postgres-fixtures';
import {expect,test,type Page} from './postgres-fixtures';
// Keep automated scrolling deterministic around the sticky marketing header.
test.use({reducedMotion:'reduce'});

async function billingReady(page:Page,navigate:()=>Promise<unknown>){
  // Register before navigation so even fast responses are observed. These
  // endpoints are real requests; the public catalog may be a test fixture.
  const responses=['status','invoices','wallets'].map(async path=>{
    const response=await page.waitForResponse(response=>new URL(response.url()).pathname===`/api/postgres/billing/${path}`&&response.request().method()==='GET');
    if(!response.ok())throw new Error(`Billing ${path} returned ${response.status()}`);
  });
  await Promise.all([...responses,navigate()]);
  // Assert data reached the UI. WebKit can leave finished() pending when a
  // redirect disposes the originating document after its response headers.
  await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
  await expect(page.getByRole('region',{name:'Invoice history',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toHaveCount(0);
}

test('public policy links and extension availability have usable destinations',async({page})=>{
  await page.goto('/contact');
  await page.getByRole('link',{name:'Privacy',exact:true}).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading',{name:'Privacy Policy',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Terms of Service',exact:true}).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole('heading',{name:'Terms of Service',exact:true})).toBeVisible();
  await page.goto('/auth/sign-up');
  await expect(page.getByRole('link',{name:'Privacy Policy',exact:true})).toHaveAttribute('href','/en/privacy');
  await expect(page.getByRole('link',{name:'Terms of Service',exact:true})).toHaveAttribute('href','/en/terms');
  await page.goto('/extension');
  const install=page.getByRole('link',{name:'Add to Chrome',exact:true});
  if(await install.count()){
    for(const link of await install.all())expect(await link.getAttribute('href')).toMatch(/^https:\/\/(chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/[^/]+\/[a-p]{32}\/?$/);
  }else await expect(page.getByText('The Chrome Web Store listing is not available yet.',{exact:true}).first()).toBeVisible();
});

test('contact form validates fields and composes the complete email without claiming delivery',async({page})=>{
  await page.addInitScript(()=>{window.open=(url)=>{document.documentElement.dataset.emailDraft=String(url);return null;};});
  await page.goto('/contact');
  const submit=page.getByRole('button',{name:'Open email draft',exact:true});
  await submit.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-email-draft');
  await page.getByLabel('Name',{exact:true}).fill('Student & reviewer');
  await page.getByLabel('Email',{exact:true}).fill('student@example.test');
  await page.getByLabel('Subject',{exact:true}).fill('Proposal help & pricing');
  await page.getByLabel('Message',{exact:true}).fill('First line\nSecond line + evidence');
  await submit.click();
  await expect(page.locator('html')).toHaveAttribute('data-email-draft',/^mailto:hello@somverba\.ai\?/);
  const draft=new URL((await page.locator('html').getAttribute('data-email-draft'))!);
  expect(draft.searchParams.get('subject')).toBe('Proposal help & pricing');
  expect(draft.searchParams.get('body')).toBe('Name: Student & reviewer\nReply email: student@example.test\n\nFirst line\nSecond line + evidence');
  await expect(page.getByLabel('Message',{exact:true})).toHaveValue('First line\nSecond line + evidence');
  await expect(page.getByText('Opens your email app. Review and send the draft there.',{exact:true})).toBeVisible();
});

test('contact fields cannot submit private data when JavaScript is unavailable',async({browser})=>{
  const context=await newClientContext(browser,{javaScriptEnabled:false});
  try{
    const page=await context.newPage();
    await page.goto('http://localhost:3200/contact');
    for(const name of ['Name','Email','Subject','Message'])await expect(page.getByLabel(name,{exact:true})).toBeDisabled();
    await expect(page.getByRole('button',{name:'Open email draft',exact:true})).toBeDisabled();
    await expect(page.locator('noscript a[href="mailto:hello@somverba.ai"]')).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
  }finally{await context.close();}
});

test('a legacy free signup link clears abandoned paid intent without advertising a free plan',async({page})=>{
  await page.goto('/auth/sign-up?plan=pro&interval=year');
  await expect(page.getByLabel('Email address',{exact:true})).toBeEnabled();
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('somverba:pending-plan:v1'))).toContain('pro');
  await page.goto('/');
  const freeLinks=page.getByRole('link',{name:'Start writing for free',exact:true});
  await expect(freeLinks).toHaveCount(0);
  await page.goto('/en/auth/sign-up?plan=free');
  await expect(page).toHaveURL(/\/auth\/sign-up\?plan=free/);
  await expect(page.getByLabel('Email address',{exact:true})).toBeEnabled();
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('somverba:pending-plan:v1'))).toBeNull();
  const signin=page.getByRole('link',{name:'Sign in',exact:true});
  await expect(signin).toHaveAttribute('href','/en/auth/sign-in?plan=free');
});

test('annual plan survives marketing, sign-in, refresh and an already authenticated signup visit',async({page})=>{
  const serverFailures:string[]=[];
  page.on('response',response=>{if(response.status()>=500&&response.url().includes('/api/postgres/'))serverFailures.push(new URL(response.url()).pathname);});
  // Public-plan fixture enables the CTA without configuring or contacting a payment provider.
  let releasePlans!:()=>void;
  const plansReady=new Promise<void>(resolve=>{releasePlans=resolve;});
  await page.route('**/api/postgres/billing/plans',async route=>{await plansReady;await route.fulfill({json:[{key:'pro',displayName:'Pro',monthlyQuotaSmall:100,monthlyQuotaLarge:10,priceMonthlyCents:1200,priceYearlyCents:12000,hasPaidCheckout:true,hasMonthlyCheckout:true,hasYearlyCheckout:true}]});});
  let checkoutRequests=0;
  await page.route('**/api/postgres/billing/checkout',route=>{checkoutRequests++;return route.fulfill({status:503,json:{error:'No payment should be initiated in this test'}});});
  const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
  await page.context().setExtraHTTPHeaders({'x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`});
  await page.goto('/');
  await page.getByRole('button',{name:/^Yearly/}).click();
  // Resolving the catalog must not remount the toggle and erase this choice.
  releasePlans();
  const start=page.getByRole('link',{name:'Choose Pro',exact:true});
  await expect(start).toHaveAttribute('href','/en/auth/sign-up?plan=pro&interval=year');
  await start.click();
  await expect(page).toHaveURL(/\/auth\/sign-up\?plan=pro&interval=year/);
  await expect(page.getByRole('heading',{name:'Create your account',exact:true})).toBeVisible();
  const alternate=page.getByRole('link',{name:'Sign in',exact:true});
  await expect(alternate).toHaveAttribute('href',/plan=pro.*interval=year/);
  await alternate.click();
  await expect(page).toHaveURL(/\/auth\/sign-in\?plan=pro.*interval=year/);
  await expect(page.getByRole('heading',{name:'Welcome back',exact:true})).toBeVisible();
  await page.getByLabel('Email address',{exact:true}).fill('postgres-e2e-0@example.test');
  await page.getByLabel('Password',{exact:true}).fill('Postgres-e2e-password-123!');
  await billingReady(page,()=>page.getByRole('button',{name:'Sign in',exact:true}).click());
  await expect(page).toHaveURL(/\/dashboard\/subscription\?checkout=pro&interval=year/);
  await expect(page.getByRole('combobox',{name:'Billing interval',exact:true})).toHaveValue('year');
  await expect(page.getByRole('status').filter({hasText:'Review your selected Pro plan'})).toBeVisible();
  await billingReady(page,()=>page.reload());
  await expect(page.getByRole('combobox',{name:'Billing interval',exact:true})).toHaveValue('year');
  await billingReady(page,()=>page.goto('/auth/sign-up?plan=pro&interval=month'));
  await expect(page).toHaveURL(/\/dashboard\/subscription\?checkout=pro&interval=month/);
  await expect(page.getByRole('combobox',{name:'Billing interval',exact:true})).toHaveValue('month');
  expect(checkoutRequests).toBe(0);
  expect(serverFailures).toEqual([]);
});

test('billing readiness waits for delayed responses and rejects a late server failure',async({page})=>{
  const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
  const login=await page.request.post('/api/postgres/auth/sign-in/email',{headers:{origin:'http://localhost:3200','x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`},data:{email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'}});
  expect(login.ok()).toBe(true);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/postgres/billing/invoices',async route=>{await gate;await route.fulfill({status:500,json:{error:'Delayed invoice failure'}});});
  let settled=false;
  const outcome=billingReady(page,()=>page.goto('/dashboard/subscription?checkout=pro&interval=year')).then(()=>{settled=true;return null;},error=>{settled=true;return error as Error;});
  try{
    await expect(page.getByRole('combobox',{name:'Billing interval',exact:true})).toHaveValue('year');
    // The previous test would have declared success at this point.
    expect(settled).toBe(false);
    release();
    expect((await outcome)?.message).toBe('Billing invoices returned 500');
  }finally{release();await outcome;}
});
