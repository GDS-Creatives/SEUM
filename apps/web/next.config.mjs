/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
  async redirects() {
    return [
      // Trips Manager is retired — dispatch is the single operations screen.
      { source: "/dashboard/trips/manager", destination: "/dashboard/trips/dispatch", permanent: false },
    ];
  },
};

export default nextConfig;
