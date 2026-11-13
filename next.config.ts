import type { NextConfig } from "next";

const graphicTraceFiles = [
  "./certificates/supabase-prod-ca-2021.crt",
  "./public/templates/menfess/*.png",
  "./src/assets/fonts/PlusJakartaSans-Variable.ttf",
];

const nextConfig: NextConfig = {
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
