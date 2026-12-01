import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  if (mode === 'cloud') {
    try {
      const target = new URL(env.VITE_API_BASE_URL || '');
      if (target.protocol !== 'https:' || target.username || target.password || target.pathname !== '/' || target.search || target.hash || ['localhost', '127.0.0.1'].includes(target.hostname)) throw new Error();
    } catch {
      throw new Error('Cloud build requires VITE_API_BASE_URL=https://<actual-backend-host>, without /api, credentials, query or hash. Set it in Vercel before deploying.');
    }
  }
  return {
    plugins: [react()],
    preview: {
      proxy: { '/api': { target: env.API_PROXY_TARGET || 'http://127.0.0.1:8000', changeOrigin: true } },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: { '/api': { target: env.API_PROXY_TARGET || 'http://127.0.0.1:8000', changeOrigin: true } },
    },
  };
});
