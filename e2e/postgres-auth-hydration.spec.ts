import {newClientContext} from './postgres-fixtures';
import {expect,test} from './postgres-fixtures';

test.use({reducedMotion:'reduce'});
const cases = [
  {path:'forgot-password',fields:['email'],submit:'Send reset code'},
  {path:'reset-password',fields:['email','code','password','confirmPassword'],submit:'Reset password'},
  {path:'verify-email',fields:['email','code'],submit:'Verify and continue'},
];

for(const {path,fields,submit} of cases){
  test(`${path} keeps all registered controls disabled without JavaScript`,async({browser,baseURL})=>{
    const context=await newClientContext(browser,{javaScriptEnabled:false});
    try{
      const page=await context.newPage();
      await page.goto(`${baseURL}/en/auth/${path}`);
      await expect(page.locator('form input[name]')).toHaveCount(fields.length);
      for(const field of fields)await expect(page.locator(`input[name="${field}"]`)).toBeDisabled();
      for(const button of await page.locator('fieldset button').all())await expect(button).toBeDisabled();
      await expect(page.getByRole('button',{name:submit,exact:true})).toBeDisabled();
      if(path==='verify-email')await expect(page.getByRole('button',{name:'Resend code',exact:true})).toBeDisabled();
      // Text-filter selectors skip noscript contents; inspect its real child.
      await expect(page.locator('noscript p')).toHaveText('Enable JavaScript to securely submit this form.');
      await expect(page.locator('noscript p')).toBeVisible();
      await expect(page).toHaveURL(`${baseURL}/en/auth/${path}`);
    }finally{await context.close();}
  });

  test(`${path} stays disabled while scripts are delayed, then hydrates and submits`,async({page})=>{
    let releaseScripts!:()=>void,blockedScripts=0;
    const scriptsReady=new Promise<void>(resolve=>{releaseScripts=resolve;});
    await page.route('**/_next/**',async route=>{
      if(route.request().resourceType()==='script'){
        blockedScripts++;
        await scriptsReady;
      }
      await route.continue();
    });
    const email='hydration@example.test',code='123456',password='Hydration-password-123!';
    const requests:{path:string;body:unknown}[]=[];
    await page.route('**/api/postgres/auth/**',async route=>{
      const request=route.request();
      if(request.method()!=='POST')return route.continue();
      requests.push({path:new URL(request.url()).pathname,body:request.postDataJSON()});
      await route.fulfill({status:200,contentType:'application/json',body:'{}'});
    });
    try{
      await page.goto(`/auth/${path}?redirect=%2Fcontact`,{waitUntil:'commit'});
      await expect.poll(()=>blockedScripts).toBeGreaterThan(0);
      for(const field of fields)await expect(page.locator(`input[name="${field}"]`)).toBeDisabled();
      await expect(page.getByRole('button',{name:submit,exact:true})).toBeDisabled();
      if(path==='verify-email')await expect(page.getByRole('button',{name:'Resend code',exact:true})).toBeDisabled();
      expect(requests).toEqual([]);
    }finally{releaseScripts();}
    const button=page.getByRole('button',{name:submit,exact:true});
    await expect(button).toBeEnabled();
    await button.click();
    // A real validation error must appear before checking that no API call escaped.
    await expect(page.locator('form').getByText('Enter a valid email address',{exact:true})).toHaveCount(1);
    expect(requests).toEqual([]);
    await page.locator('[name="email"]').fill(email);
    if(fields.includes('code'))await page.locator('[name="code"]').fill(code);
    if(fields.includes('password')){
      await page.locator('[name="password"]').fill(password);
      await page.locator('[name="confirmPassword"]').fill(password);
    }
    await button.click();
    if(path==='forgot-password'){
      await expect(page).toHaveURL(/\/auth\/reset-password\?/);
      expect(requests).toEqual([{path:'/api/postgres/auth/email-otp/request-password-reset',body:{email}}]);
      expect(new URL(page.url()).searchParams.get('email')).toBe(email);
    }else{
      await expect(page.getByRole('heading',{name:path==='reset-password'?'Password updated':'Email verified',exact:true})).toBeVisible();
      expect(requests).toEqual(path==='reset-password'?[
        {path:'/api/postgres/auth/email-otp/reset-password',body:{email,otp:code,password}},
        {path:'/api/postgres/auth/sign-in/email',body:{email,password}},
      ]:[{path:'/api/postgres/auth/email-otp/verify-email',body:{email,otp:code}}]);
      await expect(page).toHaveURL(/\/contact$/);
    }
    expect(page.url()).not.toContain(code);
    expect(page.url()).not.toContain(password);
  });

  test(`${path} preserves registered values after a failed request and allows retry`,async({page})=>{
    const email='retry@example.test',code='123456',password='Retry-password-123!';
    const endpoint=path==='forgot-password'?'request-password-reset':path==='reset-password'?'reset-password':'verify-email';
    const body={email,...(fields.includes('code')?{otp:code}:{}),...(fields.includes('password')?{password}:{})};
    const attempts:unknown[]=[];
    let releaseFailure!:()=>void;
    const failureReady=new Promise<void>(resolve=>{releaseFailure=resolve;});
    await page.route(`**/api/postgres/auth/email-otp/${endpoint}`,async route=>{
      expect(route.request().method()).toBe('POST');
      attempts.push(route.request().postDataJSON());
      if(attempts.length===1){
        await failureReady;
        await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Temporarily unavailable'})});
      }else await route.fulfill({status:200,contentType:'application/json',body:'{}'});
    });
    const signIns:unknown[]=[];
    await page.route('**/api/postgres/auth/sign-in/email',async route=>{
      signIns.push(route.request().postDataJSON());
      await route.fulfill({status:200,contentType:'application/json',body:'{}'});
    });
    await page.goto(`/auth/${path}?redirect=%2Fcontact`);
    const values:Record<string,string>={email,code,password,confirmPassword:password};
    const button=page.getByRole('button',{name:submit,exact:true});
    try{
      for(const field of fields)await page.locator(`[name="${field}"]`).fill(values[field]);
      await button.click();
      await expect.poll(()=>attempts.length).toBe(1);
      await expect(button).toBeDisabled();
    }finally{releaseFailure();}
    const error=path==='forgot-password'?'Could not send the reset code. Check the email address and try again.':path==='reset-password'?'That code did not work. It may have expired. Try requesting a new one.':'Could not verify email. Please try again.';
    await expect(page.getByText(error,{exact:true})).toBeVisible();
    await expect(button).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`/auth/${path}\\?`));
    for(const field of fields)await expect(page.locator(`[name="${field}"]`)).toHaveValue(values[field]);
    expect(attempts).toEqual([body]);
    expect(signIns).toEqual([]);
    await button.click();
    if(path==='forgot-password')await expect(page).toHaveURL(/\/auth\/reset-password\?/);
    else await expect(page).toHaveURL(/\/contact$/);
    expect(attempts).toEqual([body,body]);
    expect(signIns).toEqual(path==='reset-password'?[{email,password}]:[]);
  });
}

test('verification resend recovers after failure and uses the edited registered email',async({page})=>{
  const attempts:unknown[]=[];
  let releaseFailure!:()=>void;
  const failureReady=new Promise<void>(resolve=>{releaseFailure=resolve;});
  await page.route('**/api/postgres/auth/email-otp/send-verification-otp',async route=>{
    expect(route.request().method()).toBe('POST');
    attempts.push(route.request().postDataJSON());
    if(attempts.length===1){
      await failureReady;
      await route.fulfill({status:503,contentType:'application/json',body:'{"message":"Temporarily unavailable"}'});
    }else await route.fulfill({status:200,contentType:'application/json',body:'{}'});
  });
  await page.goto('/auth/verify-email?email=original%40example.test');
  const email=page.locator('[name="email"]');
  const resend=page.locator('button').filter({hasText:/Resend code|Sending…/});
  try{
    await expect(resend).toBeEnabled();
    await email.fill('first@example.test');
    await page.locator('[name="code"]').fill('123456');
    await resend.click();
    await expect.poll(()=>attempts.length).toBe(1);
    await expect(resend).toBeDisabled();
  }finally{releaseFailure();}
  await expect(page.getByText('Could not resend the code. Try again in a moment.',{exact:true})).toBeVisible();
  await expect(resend).toBeEnabled();
  await expect(email).toHaveValue('first@example.test');
  await expect(page.locator('[name="code"]')).toHaveValue('123456');
  await email.fill('second@example.test');
  await resend.click();
  await expect(page.getByText('A new code is on the way.',{exact:true})).toBeVisible();
  await expect(resend).toBeEnabled();
  expect(attempts).toEqual([
    {email:'first@example.test',type:'email-verification'},
    {email:'second@example.test',type:'email-verification'},
  ]);
  await expect(page).toHaveURL(/\/auth\/verify-email\?email=original%40example.test$/);
});
