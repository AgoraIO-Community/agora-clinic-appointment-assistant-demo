import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const statefulRoutes = [
  '/api/generate-agora-token',
  '/api/invite-agent',
  '/api/stop-conversation',
  '/api/clinic',
  '/api/clinic/config',
  '/api/clinic/identity',
];
const rootDir = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  async rewrites() {
    const backend = process.env.DEMO_STATEFUL_API_ORIGIN?.trim();
    if (!backend) return { beforeFiles: [], afterFiles: [], fallback: [] };

    const url = URL.parse(backend);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
      throw new Error('DEMO_STATEFUL_API_ORIGIN must be a public HTTPS origin.');
    }
    if ([process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL].includes(url.host)) {
      throw new Error('DEMO_STATEFUL_API_ORIGIN must point to a separate single-instance backend.');
    }

    return {
      beforeFiles: statefulRoutes.map(source => ({ source, destination: url.origin + source })),
      afterFiles: [],
      fallback: [],
    };
  },

  images: {
    unoptimized: true,
  },
  turbopack: {
    root: rootDir,
  },
  experimental: {
    webpackBuildWorker: true,
    parallelServerBuildTraces: true,
    parallelServerCompiles: true,
  },
};

export default nextConfig;
