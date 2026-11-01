import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {unstable_dev} from 'wrangler';
const path=value=>fileURLToPath(new URL(value,import.meta.url));
process.env.CLOUDFLARE_INCLUDE_PROCESS_ENV='false';
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE='postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test';
const common={local:true,envFiles:[path('../../apps/api/test/browser.env')],experimental:{disableExperimentalWarning:true,watch:false}};
// Wrangler's programmatic API resolves module aliases against its cwd.
process.chdir(path('../../apps/api/test'));
const api=await unstable_dev(path('../../apps/api/src/index.ts'),{...common,config:path('../../apps/api/test/wrangler.browser.jsonc'),port:8787});
let web;
try{
  process.chdir(path('..'));
  web=await unstable_dev(path('../cloudflare-worker.ts'),{...common,config:path('wrangler.preview.jsonc'),port:3200});
  const request=(pathname,options={})=>fetch(`http://localhost:3200${pathname}`,options);
  assert.equal((await request('/api/postgres/projects')).status,401);
  const session=await request('/api/postgres/auth/get-session');
  assert.equal(session.status,200);assert.equal(await session.json(),null);
  const denied=await request('/en/dashboard',{redirect:'manual'});
  assert.equal(denied.status,307);assert.match(denied.headers.get('location'),/auth\/sign-in/);
  const login=await request('/api/postgres/auth/sign-in/email',{method:'POST',headers:{origin:'http://localhost:3200','content-type':'application/json'},body:JSON.stringify({email:'postgres-e2e-0@example.test',password:'Postgres-e2e-password-123!'})});
  assert.equal(login.status,200,await login.clone().text());
  const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  assert.ok(cookie);
  const resumed=await request('/api/postgres/auth/get-session',{headers:{cookie}});
  assert.equal((await resumed.json()).user.email,'postgres-e2e-0@example.test');
  const authenticated=await request('/en/dashboard',{headers:{cookie},redirect:'manual'});
  assert.equal(authenticated.status,200,await authenticated.clone().text());
  assert.match(await authenticated.text(),/<html/);
  console.log('OpenNext workerd preview passed: API service forwarding, login cookies and authenticated SSR.');
}finally{await web?.stop();await api.stop();}
