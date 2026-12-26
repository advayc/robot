/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  distDir: 'dist',
  trailingSlash: false,
  images: { unoptimized: true },
  // The static export and the portable launcher never need a Next server.
  // Runtime workers are isolated ES modules generated before Next compiles.
  poweredByHeader: false,
}

export default nextConfig
