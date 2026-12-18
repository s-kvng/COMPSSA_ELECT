import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // Dev-only: allows LAN/IP/tunnel origins to load Next.js dev resources.
  // Production builds get no wildcard origin allowance.
  allowedDevOrigins: process.env.NODE_ENV === 'development' ? ['**.*'] : [],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.convex.cloud',
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
