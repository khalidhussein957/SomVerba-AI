import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {unstable_dev} from 'wrangler';
const require=createRequire(new URL('../../../website/package.json',import.meta.url));
const {Document,Packer,Paragraph}=require('docx');
// Synthetic local credentials only. No secrets or remote databases are loaded.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE='postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test';
process.env.CLOUDFLARE_INCLUDE_PROCESS_ENV='false';
// Programmatic Wrangler resolves aliases against cwd, so use the test config directory.
const path=value=>fileURLToPath(new URL(value,import.meta.url));
process.chdir(path('.'));
const worker=await unstable_dev(path('worker.ts'),{config:path('wrangler.browser.jsonc'),envFiles:[path('browser.env')],local:true,port:8799,vars:{NEON_AUTH_URL:'http://127.0.0.1:8799',NEON_AUTH_SECRET:'local-workerd-smoke-secret-at-least-32-characters'},experimental:{disableExperimentalWarning:true,watch:false}});
try{
 assert.equal((await worker.fetch('/health')).status,200);
 assert.deepEqual(await (await worker.fetch('/__test/db')).json(),{value:1});
 const options=await worker.fetch('/api/postgres/extension/user',{method:'OPTIONS'});assert.equal(options.status,204);assert.match(options.headers.get('Access-Control-Allow-Headers'),/Authorization/);
 assert.equal((await worker.fetch('/api/postgres/projects')).status,401);
 assert.equal((await worker.fetch('/api/postgres/billing/webhook',{method:'POST',body:'x'.repeat(1000001)})).status,413);
 const text='BT /F1 12 Tf 72 200 Td (Worker PDF text) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
 let pdf='%PDF-1.4\n';const offsets=[0];for(const [index,object] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;}
 const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 const result=await worker.fetch('/__test/pdf',{method:'POST',body:pdf});assert.equal(result.status,200,await result.clone().text());assert.match((await result.json()).text,/Worker PDF text/);
 const docx=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph('Worker DOCX text')]}]}));
 const imported=await worker.fetch('/__test/docx',{method:'POST',body:docx});assert.equal(imported.status,200,await imported.clone().text());assert.match((await imported.json()).json,/Worker DOCX text/);
 console.log('Workerd smoke passed: health, preflight, authentication, bounded webhook, PDF and DOCX extraction.');
}finally{await worker.stop();}
