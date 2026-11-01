import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", setupFiles:['./apps/website/test/r2-postgres-setup.ts'], include: ["apps/website/src/server/postgres/*.integration.ts"],
  fileParallelism: false, hookTimeout: 60000, testTimeout: 30000 } });
