import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

// ponytail: 'unsafe-inline' for scripts because Next's hydration scripts are
// inline and a per-request nonce (set in proxy.ts) would need every page to be
// dynamic. Upgrade path: nonce via proxy + `headers().get('x-nonce')`.
// 'unsafe-eval' is dev only (React Fast Refresh).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  // dev only: let the app hydrate when opened as 127.0.0.1 or via a cloudflared quick tunnel
  allowedDevOrigins: ["127.0.0.1", "*.trycloudflare.com"],
  // InvoicePdf.tsx reads these at runtime; make sure they ship with the route
  outputFileTracingIncludes: {
    "/api/invoices/[id]/pdf": ["./node_modules/@fontsource/{inter,fraunces}/files/*-latin*-normal.woff"],
    "/api/credit-notes/[id]/pdf": ["./node_modules/@fontsource/{inter,fraunces}/files/*-latin*-normal.woff"],
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
