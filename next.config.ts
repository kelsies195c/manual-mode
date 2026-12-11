import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Screenshots and demos show the app, not the framework's dev badge.
  devIndicators: false,
};

export default nextConfig;
