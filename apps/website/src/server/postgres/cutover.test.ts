import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect,test} from 'vitest';

const root=fileURLToPath(new URL('../../../../../',import.meta.url));
test('the application declares its PostgreSQL, authentication and query dependencies',()=>{
  const manifest=JSON.parse(readFileSync(join(root,'apps/website/package.json'),'utf8'));
  for(const name of ['pg','better-auth','@tanstack/react-query'])expect(manifest.dependencies[name]).toBeTruthy();
  expect(existsSync(join(root,'apps/website/src/server/postgres/schema.ts'))).toBe(true);
});
test('the app shell mounts the shared query provider and exposes the authentication route',()=>{
  expect(readFileSync(join(root,'apps/website/src/app/layout.tsx'),'utf8')).toContain('<PostgresQueryProvider>');
  expect(readFileSync(join(root,'apps/website/src/lib/postgres/client.tsx'),'utf8')).toContain('QueryClientProvider');
  expect(existsSync(join(root,'apps/website/src/app/api/postgres/auth/[...all]/route.ts'))).toBe(true);
});
