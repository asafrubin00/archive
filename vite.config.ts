import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { proxy } from './api/ext';
import { quick } from './api/quick';

// Serves /api/ext and /api/quick in local dev the same way the Vercel functions do in production.
function devApi(env: Record<string, string>): Plugin {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/ext', async (req, res) => {
        const out = await proxy(req.url?.split('?')[1] ?? '', req.headers.authorization, env);
        res.statusCode = out.status;
        res.setHeader('Content-Type', out.type);
        res.end(out.body);
      });
      server.middlewares.use('/api/quick', async (req, res) => {
        let body = ''; for await (const c of req) body += c;
        const out = await quick(req.method ?? 'GET', new URLSearchParams(req.url?.split('?')[1] ?? ''), body ? JSON.parse(body) : null, req.headers.authorization, env);
        res.statusCode = out.status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out.json));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return { plugins: [react(), devApi(env)] };
});
