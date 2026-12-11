import type { NextConfig } from "next";

const securityHeaders = [
  // The app is never shown inside another site's frame.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Browsers that have visited once will only use https from then on.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Off: with it on, every page was rendered twice on the server (a second copy kept for a
  // later visit), doubling the database work, while the app's links never load ahead anyway.
  partialPrefetching: false,
  // The container build sets this to get a small self-contained server.
  // Left off locally so `next start` keeps working for the test suites.
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  // The test runner builds into its own folder so it never disturbs `npm run dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // PDFs read the Inter font files from disk. Hosts that bundle each route
  // separately (Vercel) only ship files a route imports, so these are listed.
  outputFileTracingIncludes: {
    "/**": ["./public/fonts/**/*"],
  },
  // Tailwind CSS v4 is compiled by its Turbopack loader.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The floating dev badge sits on top of the sidebar; errors still show.
  devIndicators: false,
  // `npm run dev` opened from a phone on the home Wi-Fi (this laptop's address): without it the
  // dev server blocks its own scripts there and the pages never come to life. Development only.
  allowedDevOrigins: ["192.168.1.69"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
