const { withSentryConfig } = require("@sentry/nextjs/config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async headers() {
    const always = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      // Full URLs (athlete links carry their token) never go to other sites.
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ];
    // No other site may show the app inside a frame (clickjacking). Our own
    // pages may (the Gym Screen settings preview). The Gym Screen TV page
    // itself is left frameable - it's read-only, and some signage players
    // load pages in a frame.
    const noFraming = [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
    ];
    return [
      { source: "/:path*", headers: always },
      { source: "/((?!screen/).*)", headers: noFraming },
    ];
  },
};

module.exports = withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  // Uploading source maps needs SENTRY_AUTH_TOKEN (a build-time secret,
  // separate from the DSN — create one at sentry.io/settings/account/api/auth-tokens/).
  // With no org/project/token set, this plugin skips the upload step
  // and quietly no-ops rather than failing the build — nothing here
  // requires Sentry to be configured to build and deploy normally.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true,
  webpack: {
    treeshake: { removeDebugLogging: true },
  },
});
