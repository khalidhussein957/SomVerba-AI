import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const child=spawn(process.execPath,[
  fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url)),
  'dev','--local','--port','8787','--config',fileURLToPath(new URL('wrangler.browser.jsonc',import.meta.url)),
  '--env-file',fileURLToPath(new URL('browser.env',import.meta.url)),
],{stdio:'inherit',env:{...process.env,CLOUDFLARE_INCLUDE_PROCESS_ENV:'false',
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test'}});
child.on('exit',code=>{process.exitCode=code??1;});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
