import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(process.cwd()),
  // geoip-lite reads data files from disk. The CDP SDK has optional peer packages that webpack cannot resolve.
  // Neither should be bundled, so both load from node_modules at runtime.
  serverExternalPackages: ["geoip-lite", "@coinbase/cdp-sdk"],
};

export default nextConfig;
