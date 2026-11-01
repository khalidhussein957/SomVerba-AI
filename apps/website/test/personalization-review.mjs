import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {resolve} from "node:path";
import {mkdirSync} from "node:fs";
import {chromium, expect} from "@playwright/test";

// Synthetic local account, documents and AI responses. Never use a real database/provider.
const output = "apps/website/.next/personalization-review";
mkdirSync(output, {recursive: true});
let session = {user: {id: "workspace-preview", name: "Preview writer", email: "writer@example.test", emailVerified: true}};
const backend = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/api/postgres/auth/get-session") response.end(JSON.stringify(session));
  else {response.statusCode = 500; response.end(JSON.stringify({error: "Unexpected fixture request"}));}
});
await new Promise(done => backend.listen(0, "127.0.0.1", done));
const backendOrigin = `http://127.0.0.1:${backend.address().port}`;
const port = Number(process.env.PERSONALIZATION_REVIEW_PORT ?? 3314);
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
  await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {value: {writeText: async value => {window.__copiedAnswer = value;}}}));
  let profile = {onboardingStatus: "pending"}, failSave = false, saves = 0;
  const workspaceId = "40000000-0000-4000-8000-000000000001";
  await context.route("**/api/postgres/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace("/api/postgres/", "");
    let body = {}; try {body = request.postDataJSON() ?? {};} catch {}
    let data = [];
    if (path === "auth/get-session") data = session;
    else if (path === "account/writing") {
      if (request.method() === "POST") {saves++; if (failSave) return route.fulfill({status: 503, json: {error: "Could not save preferences"}}); profile = {...profile, ...body}; data = {saved: true};}
      else data = profile;
    } else if (path === "account") data = {_id: session?.user.id, _creationTime: Date.now(), planKey: "pro", planName: "Pro", name: "Preview writer", email: "writer@example.test", phone: null, image: null, documentCount: 0, workspaceCount: 1, totalAiRequests: 0};
    else if (path === "admin/access") data = {isAdmin: false};
    else if (path === "workspace-ops") {
      if (body.operation === "workspaces.listMine") data = [{_id: workspaceId, name: "Personal", personal: true, role: "admin"}];
      else if (body.operation === "workspaces.ensureMinePersonal") data = workspaceId;
      else if (body.operation === "onboarding.status") data = {document: false, source: false, chat: false, review: false};
    } else if (path === "editor/documents.listForWorkspace") data = {page: [], isDone: true, continueCursor: ""};
    else if (path === "billing/usage") data = {planKey: "pro", planName: "Pro", smallQuota: 500, largeQuota: 200, smallCount: 0, largeCount: 0, credits: 0, maxInputChars: 10000};
    else if (path === "billing/wallets") data = {providers: [], orders: []};
    else if (path === "billing/credits") data = {balance: 0, packs: [], ledger: [], costs: [], largeTierMultiplier: 3};
    else if (path === "billing/status") data = {planKey: "pro", planName: "Pro", status: null, interval: "month", cancelAtPeriodEnd: false, hasSnapCustomer: false, seatCount: 1, credits: 0};
    else if (path === "billing/plans") data = [{key: "pro", displayName: "Pro", monthlyQuotaSmall: 500, monthlyQuotaLarge: 200, priceMonthlyCents: 1000, priceYearlyCents: 10000, hasPaidCheckout: false}];
    else if (path === "inbox") data = {items: [], nextCursor: null, unreadCount: 0};
    else if (path === "ai/conversations") data = {items: [], nextCursor: null};
    else if (request.method() === "POST") throw Error("Unexpected mutation " + path);
    await route.fulfill({json: data});
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  console.log("Checking new-user gate and paid-plan handoff");
  await page.goto(origin + "/en/dashboard/subscription?checkout=pro&interval=year", {waitUntil: "networkidle"});
  await expect(page).toHaveURL(new RegExp("/en/onboarding"));
  expect(new URL(page.url()).searchParams.get("next")).toBe("/dashboard/subscription?checkout=pro&interval=year");
  await expect(page.getByRole("heading", {name: "What best describes you?"})).toBeVisible();
  await expect(page.getByRole("button", {name: "Continue", exact: true})).toBeDisabled();
  await page.getByRole("radio", {name: "Student", exact: true}).check();
  await page.screenshot({path: output + "/question-desktop.png", animations: "disabled", timeout: 10000});
  await page.getByRole("button", {name: "Continue", exact: true}).click();
  await page.getByRole("radio", {name: "Thesis", exact: true}).check();
  await page.reload({waitUntil: "networkidle"});
  await expect(page.getByRole("radio", {name: "Thesis", exact: true})).toBeChecked();
  await page.getByRole("combobox", {name: "Choose language"}).selectOption("so");
  await expect(page.getByRole("radio", {name: "Qoraal qalin-jabin", exact: true})).toBeChecked();
  await page.getByRole("combobox", {name: "Dooro luqadda"}).selectOption("en");
  await expect(page.getByRole("radio", {name: "Thesis", exact: true})).toBeChecked();
  await page.getByRole("button", {name: "Back", exact: true}).click();
  await expect(page.getByRole("radio", {name: "Student", exact: true})).toBeChecked();
  await page.getByRole("button", {name: "Continue", exact: true}).click();
  await expect(page.getByRole("radio", {name: "Thesis", exact: true})).toBeChecked();
  await page.getByRole("button", {name: "Continue", exact: true}).click();
  await page.getByRole("checkbox", {name: "Outlining", exact: true}).check();
  await page.getByRole("checkbox", {name: "Citations", exact: true}).check();
  await page.getByRole("button", {name: "Continue", exact: true}).click();
  await page.getByRole("radio", {name: "Soomaali", exact: true}).check();
  failSave = true;
  await page.getByRole("button", {name: "Finish setup", exact: true}).click();
  await expect(page.getByText("Could not save preferences", {exact: true})).toBeVisible();
  await expect(page.getByRole("radio", {name: "Soomaali", exact: true})).toBeChecked();
  failSave = false;
  await page.getByRole("button", {name: "Finish setup", exact: true}).click();
  await expect(page).toHaveURL(origin + "/en/dashboard/subscription?checkout=pro&interval=year");
  expect(await page.evaluate(() => sessionStorage.getItem("somverba:personalization:v1:workspace-preview:setup"))).toBe(null);
  expect(profile).toEqual({role: "student", primaryWork: "thesis", helpWith: ["outline", "citations"], writingLanguage: "so", onboardingStatus: "completed"});
  await page.goto(origin + "/en/dashboard", {waitUntil: "networkidle"});
  await expect(page.getByRole("heading", {name: "Your thesis workspace"})).toBeVisible();
  await expect(page.getByRole("link", {name: "Citations", exact: true})).toBeVisible();
  await page.goto(origin + "/en/dashboard/ai-assistant", {waitUntil: "networkidle"});
  await expect(page.getByRole("button", {name: "Help me outline a thesis", exact: true})).toBeVisible();
  await expect(page.getByRole("button", {name: "Help me identify claims that need citations", exact: true})).toBeVisible();
  await page.goto(origin + "/en/dashboard/settings", {waitUntil: "networkidle"});
  await page.getByRole("link", {name: "Edit personalization", exact: true}).click();
  await expect(page.getByRole("radio", {name: "Student", exact: true})).toBeChecked();
  await page.getByRole("button", {name: "Cancel", exact: true}).click();
  await expect(page).toHaveURL(origin + "/en/dashboard/settings");
  console.log("Checking skip, legacy users and Somali mobile layout");
  profile = {onboardingStatus: "pending"};
  await page.setViewportSize({width: 320, height: 740});
  await page.goto(origin + "/so/dashboard", {waitUntil: "networkidle"});
  await expect(page).toHaveURL(new RegExp("/so/onboarding"));
  await expect(page.getByRole("heading", {name: "Kee baa si fiican kuu qeexaya?"})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({path: output + "/question-somali-mobile.png", animations: "disabled", timeout: 10000});
  await page.getByRole("button", {name: "Hadda ka gudub", exact: true}).click();
  await expect(page).toHaveURL(origin + "/so/dashboard");
  expect(profile.onboardingStatus).toBe("skipped");
  await page.reload({waitUntil: "networkidle"});
  await expect(page).toHaveURL(origin + "/so/dashboard");
  profile = null;
  await page.goto(origin + "/en/dashboard", {waitUntil: "networkidle"});
  await expect(page.getByRole("heading", {name: "What are you working on?"})).toBeVisible();
  expect(saves).toBe(3);
  profile = {onboardingStatus:"pending"};
  await page.goto(origin+"/en/onboarding?next=%2Fdashboard%2Fsubscription%3Fcheckout%3Dpro%26interval%3Dyear",{waitUntil:"networkidle"});
  session = null;
  await page.waitForTimeout(1100);
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await expect(page).toHaveURL(/auth\/sign-in/,{timeout:20000});
  expect(new URL(page.url()).searchParams.get("redirect")).toContain("/onboarding?");
  expect(errors).toEqual([]);
  console.log("PASS: new-user gate, four questions, Back, multiple choices, save recovery, checkout handoff, tailored home/chat, Settings, Skip, legacy users and 320px Somali.");
} finally {await browser?.close(); child.kill(); await new Promise(done => backend.close(done));}
