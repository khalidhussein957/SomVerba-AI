import { productionConfigurationGaps } from "../src/server/postgres/migration-readiness";

const configurationGaps=productionConfigurationGaps(process.env);
console.log(JSON.stringify({
  configurationGaps,
  liveChecks:"Not performed: Neon connectivity, email/OAuth, payments, production browser suite, backup restore and cutover rehearsal. Fresh start selected; source import is not required.",
  productionReady:false,
},null,2));
if(configurationGaps.length)process.exitCode=1;
