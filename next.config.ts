import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // frame-ancestors only. A full script/connect policy would block the
        // inline theme bootstrap, Supabase, and Stripe.
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: "/",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
