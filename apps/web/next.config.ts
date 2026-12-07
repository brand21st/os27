import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Workspace packages shipped as TypeScript source.
  transpilePackages: ["@engage/fixtures"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
