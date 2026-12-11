import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse"],
  outputFileTracingIncludes: {
    "/api/create-chat": [
      // The ESM parser loads its worker relative to pdfjs-dist at runtime.
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdf-parse/dist/pdf-parse/cjs/pdf.worker.mjs",
      // PDF.js resolves canvas at runtime, including its platform-specific native binding.
      "./node_modules/@napi-rs/canvas/**/*",
      "./node_modules/@napi-rs/canvas-*/**/*",
    ],
  },
  allowedDevOrigins: [
    'https://812568c68320af.lhr.life'
  ]
};

export default nextConfig;
