import {fileURLToPath} from 'node:url';
import {unstable_dev} from 'wrangler';

const path=value=>fileURLToPath(new URL(value,import.meta.url));
process.env.CLOUDFLARE_INCLUDE_PROCESS_ENV='false';
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE='postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test';
const options={local:true,envFiles:[path('../../apps/api/test/browser.env')],experimental:{disableExperimentalWarning:true,watch:false}};
let api,web,stopping=false;
async function stop(code=0){
  if(stopping)return;
  stopping=true;
  await Promise.allSettled([web?.stop(),api?.stop()]);
  process.exit(code);
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>void stop());
try{
  // Programmatic Wrangler aliases resolve relative to its working directory.
  process.chdir(path('../../apps/api/test'));
  api=await unstable_dev(path('../../apps/api/src/index.ts'),{...options,config:path('../../apps/api/test/wrangler.browser.jsonc'),port:8787});
  const health=await api.fetch('/health');
  if(!health.ok)throw Error('Local API Worker did not become ready');
  process.chdir(path('..'));
  web=await unstable_dev(path('../cloudflare-worker.ts'),{...options,config:path('wrangler.preview.jsonc'),port:3200});
  console.log('Browser tests use the generated OpenNext web Worker and Hono API Worker.');
}catch(error){console.error(error);await stop(1);}
