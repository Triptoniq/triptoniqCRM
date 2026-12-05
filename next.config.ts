import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // dev only: let the app hydrate when opened as 127.0.0.1 or via a cloudflared quick tunnel
  allowedDevOrigins: ["127.0.0.1", "*.trycloudflare.com"],
  // InvoicePdf.tsx reads these at runtime; make sure they ship with the route
  outputFileTracingIncludes: {
    "/api/invoices/[id]/pdf": ["./node_modules/@fontsource/{inter,fraunces}/files/*-latin*-normal.woff"],
    "/api/credit-notes/[id]/pdf": ["./node_modules/@fontsource/{inter,fraunces}/files/*-latin*-normal.woff"],
  },
};

export default nextConfig;
