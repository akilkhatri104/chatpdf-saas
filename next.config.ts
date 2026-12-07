import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PDF.js loads its worker relative to the installed pdf-parse package.
  serverExternalPackages: ["pdf-parse"],
  outputFileTracingIncludes: {
    "/api/create-chat": ["./node_modules/pdf-parse/dist/pdf-parse/cjs/pdf.worker.mjs"],
  },
  allowedDevOrigins: [
    'https://812568c68320af.lhr.life'
  ]
};

export default nextConfig;
