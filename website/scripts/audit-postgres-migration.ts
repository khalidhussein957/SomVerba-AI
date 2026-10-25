import { readdir,readFile } from "node:fs/promises";
import { join,relative,resolve } from "node:path";
import { convexDependencies,productionConfigurationGaps } from "../src/server/postgres/migration-readiness";

const root=resolve(import.meta.dirname,"../..");
const dependencies:{file:string;imports:string[]}[]=[];
async function walk(directory:string) {
  for(const entry of await readdir(directory,{withFileTypes:true})) {
    if(["node_modules",".next",".output",".wxt",".git","build","dist"].includes(entry.name))continue;
    const path=join(directory,entry.name);
    if(entry.isSymbolicLink())continue;
    if(entry.isDirectory())await walk(path);
    else if(/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec|integration)\./.test(entry.name)) {
      const imports=convexDependencies(await readFile(path,"utf8"));
      if(imports.length)dependencies.push({file:relative(root,path).replaceAll("\\","/"),imports});
    }
  }
}
await walk(join(root,"website/src"));
await walk(join(root,"som-verba-ai"));
await walk(join(root,"shared"));
const configurationGaps=productionConfigurationGaps(process.env);
console.log(JSON.stringify({
  runtimeDependencyFiles:dependencies.length,dependencies,configurationGaps,
  liveChecks:"Not performed: Neon connectivity, email/OAuth, payments, production browser suite, backup restore and cutover rehearsal. Fresh start selected; source import is not required.",
  productionReady:false,
},null,2));
if(dependencies.length || configurationGaps.length)process.exitCode=1;
