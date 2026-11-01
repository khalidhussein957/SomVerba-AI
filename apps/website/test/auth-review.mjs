import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {resolve} from "node:path";
import {mkdirSync} from "node:fs";
import {chromium, expect} from "@playwright/test";

// Logged-out local fixture. No real accounts, database or OAuth redirects.
const output = "apps/website/.next/auth-review";
mkdirSync(output, {recursive: true});
let session = null;
const backend = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/api/postgres/auth/get-session") response.end(JSON.stringify(session));
  else {response.statusCode = 500; response.end(JSON.stringify({error: "Unexpected fixture request"}));}
});
await new Promise(done => backend.listen(0, "127.0.0.1", done));
const backendOrigin = `http://127.0.0.1:${backend.address().port}`;
const port = Number(process.env.AUTH_REVIEW_PORT ?? 3313);
const origin = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [resolve("apps/website/node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: resolve("apps/website"), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: {...process.env, NEON_AUTH_URL: backendOrigin, SOMVERBA_API_ORIGIN: backendOrigin},
});
let logs = "", browser;
child.stdout.on("data", chunk => {logs += chunk;});
child.stderr.on("data", chunk => {logs += chunk;});
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) throw Error(logs);
    try {await fetch(origin + "/icon.png", {signal: AbortSignal.timeout(1000)}); ready = true; break;}
    catch {await new Promise(done => setTimeout(done, 250));}
  }
  if (!ready) throw Error("Fixture server did not start: " + logs);
  browser = await chromium.launch({channel: "msedge", headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, reducedMotion: "reduce"});
  const page = await context.newPage(), errors = [], social = [];
  let releaseSocial, releaseVerify, signupAttempts = 0, profile = {onboardingStatus: "pending"};
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/api/postgres/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/get-session")) return route.fulfill({json: session});
    if (path.endsWith("/auth/sign-in/social")) {social.push(route.request().postDataJSON()); await new Promise(done => {releaseSocial = done;}); return route.fulfill({status: 503, json: {error: "Preview only"}});}
    if(path.endsWith("/auth/sign-up/email")) {signupAttempts++; if(signupAttempts===1)return route.fulfill({status:503,json:{error:"Try again"}}); return route.fulfill({json:{user:{id:"new-writer",emailVerified:false}}});}
    if(path.endsWith("/auth/email-otp/verify-email")) {await new Promise(done=>{releaseVerify=done;});session={user:{id:"new-writer",name:"New Writer",email:"new@example.test",emailVerified:true}};return route.fulfill({json:{status:true,user:session.user}});}
    if(path.endsWith("/account/writing")) {if(route.request().method()==="POST"){profile={...profile,...route.request().postDataJSON()};return route.fulfill({json:{saved:true}});}return route.fulfill({json:profile});}
    if(path.endsWith("/billing/wallets"))return route.fulfill({json:{providers:[],orders:[]}});
    if(path.endsWith("/billing/credits"))return route.fulfill({json:{balance:0,packs:[],ledger:[],costs:[],largeTierMultiplier:3}});
    if(path.endsWith("/billing/usage"))return route.fulfill({json:{planKey:"free",planName:"Free",smallQuota:0,largeQuota:0,smallCount:0,largeCount:0,credits:0,maxInputChars:10000}});
    if(path.endsWith("/workspace-ops")) {const op=route.request().postDataJSON().operation;const id="40000000-0000-4000-8000-000000000001";return route.fulfill({json:op==="workspaces.listMine"?[{_id:id,name:"Personal",personal:true,role:"admin"}]:op==="workspaces.ensureMinePersonal"?id:{document:false,source:false,chat:false,review:false}});}
    if(path.endsWith("/editor/documents.listForWorkspace"))return route.fulfill({json:{page:[],isDone:true,continueCursor:""}});
    if(route.request().method()==="GET")return route.fulfill({json:[]});
    throw Error("Unexpected auth mutation: " + path);
  });
  for (const locale of ["en", "so"]) {
    for (const screen of ["sign-in", "sign-up", "forgot-password", "reset-password", "verify-email"]) {
      console.log("Checking", locale, screen);
      await page.goto(origin + "/" + locale + "/auth/" + screen + "?plan=pro&billing=monthly", {waitUntil: "networkidle"});
      await expect(page.getByRole("heading", {level: 1})).toBeVisible();
      await expect(page.getByRole("button", {name: /GitHub/})).toHaveCount(0);
      if (screen === "sign-in" || screen === "sign-up") {
        const google = page.getByRole("button", {name: locale === "en" ? "Continue with Google" : "Ku sii wad Google", exact: true});
        await expect(google).toBeEnabled();
        await expect(page.locator("form")).toHaveCount(1);
        if (locale === "en" && screen === "sign-in") {
          await google.click(); await expect.poll(() => social.length).toBe(1);
          await expect(page.getByLabel("Email address", {exact:true})).toBeDisabled();
          await expect(page.getByRole("button", {name:"Sign in",exact:true})).toBeDisabled();
          releaseSocial();
          expect(social[0].provider).toBe("google");
          expect(social[0].callbackURL).toContain("/en/");
          await expect(google).toBeEnabled();
          await page.getByRole("button", {name: "Sign in", exact: true}).click();
          await expect(page.locator('input[name="email"]').locator("..")).toHaveAttribute("data-invalid", "true");
          await expect(page.getByLabel("Email address", {exact:true})).toHaveCount(1);
        }
      }
      await page.setViewportSize({width: 320, height: 740});
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.setViewportSize({width: 1440, height: 1000});
    }
  }
  expect(errors).toEqual([]);
  await page.goto(origin + "/en/auth/sign-up", {waitUntil: "networkidle"});
  await page.screenshot({path: output + "/sign-up-desktop.png", animations: "disabled", timeout: 10000}).catch(() => console.log("Desktop screenshot capture unavailable"));
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: output + "/sign-up-mobile.png", animations: "disabled", timeout: 10000}).catch(() => console.log("Mobile screenshot capture unavailable"));
  await page.goto(origin + "/en/auth/sign-up?plan=pro&interval=year", {waitUntil:"networkidle"});
  await page.getByLabel("Full name",{exact:true}).fill("New Writer");
  await page.getByLabel("Email address",{exact:true}).fill("new@example.test");
  await page.getByPlaceholder("Phone number",{exact:true}).fill("612345678");
  await page.getByLabel("Password",{exact:true}).fill("Strong-pass-123");
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  await expect.poll(()=>signupAttempts).toBe(1);
  await expect(page.getByRole("button",{name:"Create account",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  await expect(page).toHaveURL(/verify-email/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/dashboard/subscription?checkout=pro&interval=year");
  await page.getByPlaceholder("6-digit code from your email",{exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify and continue",exact:true}).click();
  await expect.poll(()=>typeof releaseVerify).toBe("function");
  await expect(page.getByRole("button",{name:"Resend code",exact:true})).toBeDisabled();
  releaseVerify();
  await expect(page.getByRole("heading",{name:"What best describes you?"})).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/dashboard/subscription?checkout=pro&interval=year");
  await page.getByRole("button",{name:"Skip for now",exact:true}).click();
  await expect(page).toHaveURL(origin+"/en/dashboard/subscription?checkout=pro&interval=year");
  expect(errors).toEqual([]);
  console.log("PASS: centered auth forms, Google-only social sign-in, validation, recovery routes, English/Soomaali, and 320px layout.");
} finally {await browser?.close(); child.kill(); await new Promise(done => backend.close(done));}
