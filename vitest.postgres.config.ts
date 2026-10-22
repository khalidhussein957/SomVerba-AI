import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["website/src/server/postgres/*.integration.ts"],
  fileParallelism: false, hookTimeout: 60000, testTimeout: 30000 } });
