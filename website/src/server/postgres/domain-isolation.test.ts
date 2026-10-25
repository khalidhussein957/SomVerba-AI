// @vitest-environment node
import {readFile,readdir} from 'node:fs/promises';
import {expect,test} from 'vitest';
import {convexDependencies} from './migration-readiness';

test('PostgreSQL domain helpers do not load the legacy backend',async()=>{
  const root=new URL('../../../',import.meta.url);
  const paths=['src/server/postgres/projects.ts','src/server/postgres/discussions.ts','src/server/postgres/workspaces.ts','src/server/postgres/research.ts','src/lib/proposal-storage.ts','src/lib/postgres/contracts.ts','src/lib/postgres/client.tsx'];
  for(const path of paths)expect(convexDependencies(await readFile(new URL(path,root),'utf8')),path).toEqual([]);
  const shared=new URL('../shared/',root);
  for(const file of await readdir(shared))if(file.endsWith('.ts'))expect(convexDependencies(await readFile(new URL(file,shared),'utf8')),file).toEqual([]);
});
