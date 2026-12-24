import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { proxy } from './api/ext';
import { apple } from './api/apple';
import { quick } from './api/quick';

// Serves /api/ext, /api/quick and /api/apple in local dev the same way the Vercel functions do in production.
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
      for (const [path, run] of [['/api/quick', quick], ['/api/apple', apple]] as const) server.middlewares.use(path, async (req, res) => {
        let body = ''; for await (const c of req) body += c;
        const out = await run(req.method ?? 'GET', new URLSearchParams(req.url?.split('?')[1] ?? ''), body ? JSON.parse(body) : null, req.headers.authorization, env);
        res.statusCode = out.status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out.json));
      });
    },
  };
}

/** version.json says which build is live, so an open tab can tell it's out of date (src/components/NewVersion.tsx). */
const versionFile = (build: string): Plugin => ({ name: 'version-file', apply: 'build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) }); } });

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const build = command === 'build' ? process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? String(Date.now()) : 'dev';
  return { plugins: [react(), devApi(env), versionFile(build)], define: { __BUILD__: JSON.stringify(build) } };
});
