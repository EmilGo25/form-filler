/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-contained server bundle for the Docker image.
  output: 'standalone',
  // Silences the workspace-root inference warning when a parent dir has a lockfile.
  turbopack: { root: import.meta.dirname },
  serverExternalPackages: ['@anthropic-ai/sdk', '@anthropic-ai/claude-agent-sdk'],
};

export default nextConfig;
