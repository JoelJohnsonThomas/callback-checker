import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    // Runs Tailwind CSS on every stylesheet.
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
