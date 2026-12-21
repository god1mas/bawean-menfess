import type { NextConfig } from "next";

const graphicTraceFiles = [
  "./certificates/supabase-prod-ca-2021.crt",
  "./public/templates/menfess/universal.webp",
  "./src/assets/fonts/Poppins-Regular.ttf",
  "./src/assets/emoji/twemoji/*.svg",
];

const nextConfig: NextConfig = {
  async headers() {
    const pageHeaders = [
      {
        key: "X-Frame-Options",
        value: "DENY",
      },
      {
        key: "Referrer-Policy",
        value: "same-origin",
      },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      {
        key: "Content-Security-Policy",
        value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
      },
      ...(process.env.NODE_ENV === "production"
        ? [
            {
              key: "Content-Security-Policy-Report-Only",
              value: [
                "default-src 'self'",
                "script-src 'self'",
                "style-src 'self' 'unsafe-inline'",
                "img-src 'self' blob: data:",
                "font-src 'self' data:",
                "connect-src 'self'",
                "worker-src 'self' blob:",
                "object-src 'none'",
                "base-uri 'self'",
                "frame-ancestors 'none'",
                "form-action 'self'",
              ].join("; "),
            },
          ]
        : []),
    ];

    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Referrer-Policy",
            value: "no-referrer",
          },
        ],
      },
      ...[
        "/",
        "/kirim",
        "/lacak",
        "/aturan",
        "/privasi",
        "/tentang",
        "/admin/:path*",
      ].map((source) => ({
        source,
        headers: pageHeaders,
      })),
    ];
  },
  reactStrictMode: true,
  typedRoutes: true,
  allowedDevOrigins: ["127.0.0.1"],
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingIncludes: {
    "/admin": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/session": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/auth/[...all]": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/moderation": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/moderation/[id]": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/moderation/[id]/graphic": graphicTraceFiles,
    "/api/admin/moderation/[id]/graphic/save": graphicTraceFiles,
    "/api/admin/graphics": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/graphics/[id]": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/admin/graphics/bulk": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/internal/photo-cleanup": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/public/*": ["./certificates/supabase-prod-ca-2021.crt"],
    "/api/webhooks/saweria": ["./certificates/supabase-prod-ca-2021.crt"],
  },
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
