import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Workspace packages shipped as TypeScript source.
  transpilePackages: ["@engage/fixtures"],
  // The Docker image (apps/web/Dockerfile) runs the self-contained server; local dev is unchanged.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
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
