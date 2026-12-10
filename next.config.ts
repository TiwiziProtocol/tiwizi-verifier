import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // Trace from this directory so the standalone bundle never pulls in the monorepo root.
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  poweredByHeader: false,
  reactStrictMode: true,
  // No analytics, no image optimizer, no remote images: nothing here talks to third parties.
  images: { unoptimized: true },
  devIndicators: false,
};

export default config;
