import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dev server blocks HMR from 127.0.0.1 unless it is allowlisted, and
  // without that socket the dev client never hydrates.
  allowedDevOrigins: ["127.0.0.1"],
  // Briefs are files written after the Korean close. Cache Components would
  // freeze those reads into a static shell, so this app renders them per request.
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        // The worker file must never be served from a stale HTTP cache, or updates would not reach the phone.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
      },
    ];
  },
  serverExternalPackages: ["node-cron"],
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
