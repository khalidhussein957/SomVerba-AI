import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect,test} from 'vitest';
import {convexDependencies} from './migration-readiness';

test('application and extension runtime modules never import the Convex backend',()=>{
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const failures:string[]=[];
  function walk(directory:string){
    for(const entry of readdirSync(directory,{withFileTypes:true})){
      if(['node_modules','.next','build','dist','.plasmo','.output','.wxt'].includes(entry.name)||entry.isSymbolicLink())continue;
      const path=join(directory,entry.name);
      if(entry.isDirectory())walk(path);
      else if(/\.[cm]?[jt]sx?$/.test(entry.name)&&! /\.(test|spec|integration)\./.test(entry.name)){
        for(const dependency of convexDependencies(readFileSync(path,'utf8')))failures.push(`${relative(root,path)}: ${dependency}`);
      }
    }
  }
  walk(join(root,'website/src'));walk(join(root,'som-verba-ai'));walk(join(root,'shared'));
  expect(failures).toEqual([]);
});

test('repository packages and test configuration cannot restore the retired backend',()=>{
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  for(const directory of ['', 'website', 'som-verba-ai']){
    const manifest=JSON.parse(readFileSync(join(root,directory,'package.json'),'utf8'));
    const dependencies={...manifest.dependencies,...manifest.devDependencies,...manifest.optionalDependencies,...manifest.peerDependencies};
    expect(Object.keys(dependencies).filter(name=>/^(convex(?:-test)?$|@convex-dev\/)/.test(name))).toEqual([]);
    expect(Object.values(manifest.scripts??{}).filter(command=>/convex|e2e:legacy|setup-backend|start-backend/.test(String(command)))).toEqual([]);
  }
  expect(existsSync(join(root,'convex'))).toBe(false);
  expect(readFileSync(join(root,'vitest.config.ts'),'utf8')).not.toMatch(/convex/);
});
