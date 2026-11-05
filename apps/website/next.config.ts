import type { NextConfig } from "next";
import path from "node:path";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // The mocked Word suite must not lock the user's running Word HTTPS server.
  distDir: process.env.SOMVERBA_WORD_E2E === "1" ? ".next-word-e2e" : ".next",
  transpilePackages: ["@somverba/ui", "@somverba/shared", "@somverba/database"],
  // Node tracing misses pg's Worker-only socket implementation. OpenNext must
  // still resolve it when bundling the shared server modules for workerd.
  outputFileTracingIncludes: {
    "/*": [
      "../../node_modules/.pnpm/pg-cloudflare@*/node_modules/pg-cloudflare/dist/**/*",
    ],
  },
  async rewrites() {
    const apiOrigin = process.env.SOMVERBA_API_ORIGIN;
    if (!apiOrigin) return [];
    const target = new URL(apiOrigin);
    if (
      !["http:", "https:"].includes(target.protocol) ||
      target.username ||
      target.password ||
      target.pathname !== "/" ||
      target.search ||
      target.hash
    ) {
      throw new Error(
        "SOMVERBA_API_ORIGIN must be an HTTP(S) origin without credentials",
      );
    }
    return {
      beforeFiles: [
        {
          source: "/api/postgres/:path*",
          destination: `${target.origin}/api/postgres/:path*`,
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  turbopack: {
    root: path.resolve(__dirname, "../.."),
  },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
