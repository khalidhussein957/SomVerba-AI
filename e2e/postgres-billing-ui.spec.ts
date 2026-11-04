import {test,expect,type Page} from './postgres-fixtures';

const workspaceId='billing-ui-workspace';
const workspaceName='Editorial workspace';

async function mockBilling(page:Page,{role='admin',fallback=false}:{role?:string;fallback?:boolean}={}){
  const requests:string[]=[];
  await page.route('**/api/postgres/workspaces',route=>route.fulfill({json:[{id:workspaceId,name:workspaceName,role}]}));
  await page.route('**/api/postgres/billing/**',async route=>{
    const url=new URL(route.request().url());
    const endpoint=url.pathname.split('/').at(-1)!;
    const scope=url.searchParams.get('workspaceId');
    requests.push(`${endpoint}${url.search}`);
    const team=!!scope&&!fallback;
    const plan={key:team?'team':'pro',displayName:team?'Team':'Pro',monthlyQuotaSmall:1000,monthlyQuotaLarge:100,maxInputChars:20000,priceMonthlyCents:1500,priceYearlyCents:15000,maxDocuments:100,maxFileStorageMb:1000,hasPaidCheckout:true,hasMonthlyCheckout:true,hasYearlyCheckout:true,walletCheckout:true};
    const responses:Record<string,unknown>={
      status:{planKey:plan.key,planName:plan.displayName,status:'prepaid',interval:'month',cancelAtPeriodEnd:false,hasSnapCustomer:false,seatCount:3,credits:scope?9876:123},
      plans:[{...plan,key:'pro',displayName:'Pro'},{...plan,key:'team',displayName:'Team'}],
      invoices:[{id:'invoice-ui',amountCents:1500,currency:'usd',status:'paid',hostedUrl:'https://example.test/invoice',paidAt:'2026-11-01',updatedAt:'2026-11-01'}],
      usage:{requestedWorkspaceId:scope,effectiveWorkspaceId:team?scope:null,planKey:plan.key,planName:plan.displayName,smallCount:125,largeCount:12,smallQuota:1000,largeQuota:100,maxInputChars:20000,allowedIntents:[],credits:team?9876:123},
      credits:{balance:scope?9876:123,packs:[{key:'credits_100',credits:100,priceCents:500}],ledger:[],costs:[],largeTierMultiplier:3},
      wallets:{providers:['waafipay','premier'],orders:[]},
    };
    if(endpoint in responses)await route.fulfill({json:responses[endpoint]});
    else await route.fulfill({status:400,json:{error:'Unexpected billing action in read-only browser test'}});
  });
  return requests;
}

test.beforeEach(async({page})=>{
  const login=await page.request.post('/api/postgres/auth/sign-in/email',{headers:{origin:'http://localhost:3200'},data:{email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'}});
  expect(login.ok()).toBe(true);
});
test.afterEach(async({page,browserName})=>{
  if(browserName==='firefox'){
    // Firefox can fail removing a Juggler progress listener when context
    // disposal owns the live tab. Drain our routes and close it explicitly.
    await page.goto('about:blank');
    await page.unrouteAll({behavior:'wait'});
    await page.close({runBeforeUnload:false});
  }
});

for(const width of [320,1280]){
  test(`personal billing and usage remain separate at ${width}px`,async({page},testInfo)=>{
    await page.setViewportSize({width,height:900});
    await mockBilling(page);
    await page.goto('/en/dashboard/subscription');
    await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Monthly allowance',exact:true})).toHaveCount(0);
    await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`personal-plans-${width}.png`),fullPage:true});
    await page.getByRole('navigation',{name:'Billing navigation'}).getByRole('link',{name:'Usage',exact:true}).click();
    await expect(page).toHaveURL(/\/en\/dashboard\/usage$/);
    await expect(page.getByRole('heading',{name:'Usage',exact:true,level:1})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Monthly allowance',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toHaveCount(0);
    await expect(page.getByRole('combobox',{name:'Prepaid plan',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`personal-usage-${width}.png`),fullPage:true});
  });
}

test('workspace navigation preserves scope and members cannot manage payments',async({page},testInfo)=>{
  const requests=await mockBilling(page,{role:'member'});
  await page.goto(`/en/dashboard/workspace/billing?workspaceId=${workspaceId}`);
  await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
  await expect(page.getByText('Only workspace admins can manage payments.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Choose |Manage billing|Request wallet payment|Cancel at period end/})).toHaveCount(0);
  await page.getByRole('navigation',{name:'Billing navigation'}).getByRole('link',{name:'Usage',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`/en/dashboard/workspace/usage\\?workspaceId=${workspaceId}$`));
  await expect(page.getByRole('heading',{name:'Workspace AI credits',exact:true})).toBeVisible();
  await expect(page.getByText(workspaceName,{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('button',{name:/Buy .*credits|Request wallet payment/})).toHaveCount(0);
  expect(requests.some(path=>path.startsWith('invoices'))).toBe(false);
  await page.screenshot({path:testInfo.outputPath('workspace-member-usage.png'),fullPage:true});
});

test('workspace admin pages fit mobile and retain the selected workspace',async({page},testInfo)=>{
  await page.setViewportSize({width:320,height:900});
  await mockBilling(page);
  await page.goto(`/en/dashboard/workspace/billing?workspaceId=${workspaceId}`);
  await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('workspace-admin-plans-320.png'),fullPage:true});
  await page.getByRole('navigation',{name:'Billing navigation'}).getByRole('link',{name:'Usage',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`/en/dashboard/workspace/usage\\?workspaceId=${workspaceId}$`));
  await expect(page.getByRole('heading',{name:'Workspace AI credits',exact:true})).toBeVisible();
  await expect(page.getByText('9,876 credits',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Invoices',exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('workspace-admin-usage-320.png'),fullPage:true});
});

test('workspace fallback identifies personal allowance without exposing workspace credits',async({page},testInfo)=>{
  await mockBilling(page,{fallback:true});
  await page.goto(`/en/dashboard/workspace/usage?workspaceId=${workspaceId}`);
  await expect(page.getByText('This workspace uses your personal AI allowance. Workspace credits are not used.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Monthly allowance',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:/^(Workspace AI credits|AI credits)$/})).toHaveCount(0);
  await expect(page.getByText('9,876 credits',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'View personal usage',exact:true})).toHaveAttribute('href','/en/dashboard/usage');
  await page.screenshot({path:testInfo.outputPath('workspace-personal-fallback.png'),fullPage:true});
});

test('account links remain personal and locale switching preserves usage route',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await mockBilling(page);
  await page.goto('/en/dashboard/usage');
  await expect(page.getByRole('heading',{name:'Usage',exact:true,level:1})).toBeVisible();
  await page.getByRole('button',{name:'Account menu',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'Plans & billing',exact:true})).toHaveAttribute('href','/en/dashboard/subscription');
  await expect(page.getByRole('menuitem',{name:'Usage',exact:true})).toHaveAttribute('href','/en/dashboard/usage');
  await page.getByRole('menuitemradio',{name:'Soomaali',exact:true}).click();
  await expect(page).toHaveURL(/\/so\/dashboard\/usage$/);
  await expect(page.locator('a[href="/so/dashboard/subscription"]').first()).toBeVisible();
  await page.getByRole('button',{name:'Liiska akoonka',exact:true}).click();
  await page.getByRole('menuitemradio',{name:'English',exact:true}).click();
  await expect(page).toHaveURL(/\/en\/dashboard\/usage$/);
});

test('sidebar allowance follows personal and explicit workspace routes instead of the active workspace',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await mockBilling(page);
  const activeWorkspaceId='other-active-workspace';
  await page.addInitScript(activeId=>{
    localStorage.setItem('somverba:ui',JSON.stringify({state:{activeWorkspaceId:activeId},version:0}));
  },activeWorkspaceId);
  await page.route('**/api/postgres/workspace-ops',async route=>{
    if(route.request().postDataJSON()?.operation!=='workspaces.listMine')return route.continue();
    await route.fulfill({json:[
      {_id:activeWorkspaceId,_creationTime:0,name:'Other active workspace',ownerUserId:'test-owner',personal:false,role:'admin'},
      {_id:workspaceId,_creationTime:0,name:workspaceName,ownerUserId:'test-owner',personal:false,role:'admin'},
    ]});
  });
  const sidebar=page.locator('[data-sidebar="sidebar"]');
  const allowance=sidebar.getByRole('link').filter({has:page.locator('dt').filter({hasText:'Standard remaining'})});
  await page.goto('/en/dashboard/usage');
  await expect(sidebar.getByRole('button',{name:/Other active workspace/})).toBeVisible();
  await expect(allowance).toHaveAttribute('href','/en/dashboard/usage');
  await expect(allowance).toContainText('Personal plan');
  await page.goto(`/en/dashboard/workspace/usage?workspaceId=${workspaceId}`);
  await expect(sidebar.getByRole('button',{name:/Other active workspace/})).toBeVisible();
  await expect(allowance).toHaveAttribute('href',`/en/dashboard/workspace/usage?workspaceId=${workspaceId}`);
  await expect(allowance).toContainText('Workspace plan');
});
