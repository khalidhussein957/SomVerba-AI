import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {unstable_dev} from 'wrangler';
process.env.CLOUDFLARE_INCLUDE_PROCESS_ENV='false';
const worker=await unstable_dev('test/r2-worker.ts',{config:'test/wrangler.browser.jsonc',envFiles:[fileURLToPath(new URL('browser.env',import.meta.url))],local:true,port:8798,experimental:{disableExperimentalWarning:true,watch:false}});
try {
 const response=await worker.fetch('/');assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual(await response.json(),{stored:true,read:true,deleted:true});
 console.log('PASS: actual local R2 binding stores, reads and deletes private objects. No remote bucket used.');
} finally {await worker.stop();}
