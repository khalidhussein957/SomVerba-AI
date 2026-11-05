import {expect,test,type Page} from './postgres-fixtures';
const id='12da1234-1111-4111-8111-123456789abc';
async function login(page:Page){
 const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
 const result=await page.request.post('/api/postgres/auth/sign-in/email',{headers:{origin:'http://localhost:3200','x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`},data:{email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'}});
 expect(result.ok()).toBe(true);
}
test('unknown wallet outcome survives refresh and prevents another charge',async({page})=>{
 await login(page);let purchases=0,settled=false;
 let releasePlans!:()=>void;const plansReady=new Promise<void>(resolve=>{releasePlans=resolve;});
 await page.route('**/api/postgres/billing/plans',async route=>{await plansReady;await route.continue();});
 await page.route('**/api/postgres/billing/wallets',route=>route.fulfill({json:{providers:['waafipay'],orders:settled?[{id,provider:'waafipay',status:'unknown',amountCents:1200,transactionId:null}]:[]}}));
 await page.route('**/api/postgres/billing/wallet-purchase',async route=>{purchases++;settled=true;await route.fulfill({json:{id,provider:'waafipay',status:'unknown',amountCents:1200,transactionId:null}});});
 try{
  await page.goto('/dashboard/subscription');
  await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
  await expect(page.locator('#wallet-payments').getByRole('status')).toHaveText('Loading payment options...');
  await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toHaveCount(0);expect(purchases).toBe(0);
 }finally{releasePlans();}
 await page.getByLabel('Wallet phone number').fill('+252611234567');
 await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Request wallet payment',exact:true}).click();
 await expect(page.getByText(/Payment outcome is unconfirmed/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toBeDisabled();
 await page.reload();
 await expect(page.getByText(/Payment outcome is unconfirmed/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toBeDisabled();expect(purchases).toBe(1);
});
test('Premier pending payment polls status and completes without repeating the charge',async({page})=>{
 await login(page);let purchases=0,checks=0,status:'pending'|'paid'|undefined;
 const order=()=>({id,provider:'premier',status,amountCents:1200,transactionId:'premier-browser-fixture'});
 await page.route('**/api/postgres/billing/wallets',route=>route.fulfill({json:{providers:['premier'],orders:status?[order()]:[]}}));
 await page.route('**/api/postgres/billing/wallet-purchase',async route=>{purchases++;status='pending';await route.fulfill({json:order()});});
 await page.route('**/api/postgres/billing/wallet-check',async route=>{checks++;status='paid';await route.fulfill({json:order()});});
 await page.goto('/dashboard/subscription');
 await expect(page.getByRole('heading',{name:'Plans & billing',exact:true,level:1})).toBeVisible();
 await expect(page.getByRole('heading',{name:'AI credits',exact:true})).toHaveCount(0);
 await page.getByLabel('Wallet provider').selectOption('premier');
 await page.getByLabel('Wallet phone number').fill('+252611234567');
 await page.getByRole('button',{name:'Request wallet payment',exact:true}).click();
 await expect(page.getByText(/Awaiting wallet approval/)).toBeVisible();
 await expect(page.locator('#wallet-payments li').filter({hasText:'Paid'})).toBeVisible({timeout:20000});
 await expect(page.getByRole('button',{name:'Request wallet payment',exact:true})).toBeEnabled();expect(purchases).toBe(1);expect(checks).toBeGreaterThan(0);
});
