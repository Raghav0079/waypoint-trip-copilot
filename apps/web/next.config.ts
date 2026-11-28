import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@waypoint/schemas"],
};

export default nextConfig;
