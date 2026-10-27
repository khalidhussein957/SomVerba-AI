import {expect,test} from '@playwright/test';

test.use({reducedMotion:'reduce'});
const cases = [
  {path:'forgot-password',fields:['email'],submit:'Send reset code'},
  {path:'reset-password',fields:['email','code','password','confirmPassword'],submit:'Reset password'},
  {path:'verify-email',fields:['email','code'],submit:'Verify and continue'},
];

for(const {path,fields,submit} of cases){
  test(`${path} keeps all registered controls disabled without JavaScript`,async({browser,baseURL})=>{
    const context=await browser.newContext({javaScriptEnabled:false});
    try{
      const page=await context.newPage();
      await page.goto(`${baseURL}/auth/${path}`);
      await expect(page.locator('form input[name]')).toHaveCount(fields.length);
      for(const field of fields)await expect(page.locator(`input[name="${field}"]`)).toBeDisabled();
      for(const button of await page.locator('fieldset button').all())await expect(button).toBeDisabled();
      await expect(page.getByRole('button',{name:submit,exact:true})).toBeDisabled();
      if(path==='verify-email')await expect(page.getByRole('button',{name:'Resend code',exact:true})).toBeDisabled();
      // Text-filter selectors skip noscript contents; inspect its real child.
      await expect(page.locator('noscript p')).toHaveText('Enable JavaScript to securely submit this form.');
      await expect(page.locator('noscript p')).toBeVisible();
      await expect(page).toHaveURL(`${baseURL}/auth/${path}`);
    }finally{await context.close();}
  });

  test(`${path} validates real registered fields and submits after hydration`,async({page})=>{
    const email='hydration@example.test',code='123456',password='Hydration-password-123!';
    const requests:{path:string;body:unknown}[]=[];
    await page.route('**/api/postgres/auth/**',async route=>{
      const request=route.request();
      if(request.method()!=='POST')return route.continue();
      requests.push({path:new URL(request.url()).pathname,body:request.postDataJSON()});
      await route.fulfill({status:200,contentType:'application/json',body:'{}'});
    });
    await page.goto(`/auth/${path}?redirect=%2Fcontact`);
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
}
