/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  distDir: 'dist',
  trailingSlash: false,
  images: { unoptimized: true },
  // The static export and the portable launcher never need a Next server.
  // Runtime workers are isolated ES modules generated before Next compiles.
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
}

// Keep development-only server files completely out of the portable export.
export default (phase) => ({
  ...nextConfig,
  distDir: phase === 'phase-development-server' ? '.next' : nextConfig.distDir,
})
