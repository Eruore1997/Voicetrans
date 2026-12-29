import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: { ignoreDuringBuilds: true },
  serverExternalPackages: ["z-ai-web-dev-sdk"],
  allowedDevOrigins: ["*"],
  output: "standalone",
};

export default nextConfig;
