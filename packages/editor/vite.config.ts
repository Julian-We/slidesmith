import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const server = 'http://127.0.0.1:3000';
const require = createRequire(import.meta.url);

/**
 * Moveable (drag/resize/rotate handles) runs inside the preview iframe, so it injects its CSS into
 * the iframe's document. Serve its UMD build at /preview/moveable.min.js (dev) and copy it into
 * the build output. It is only loaded by the editor preview, never written to a deck.
 */
function previewRuntime(): Plugin {
  const file = require.resolve('moveable/dist/moveable.min.js');
  const url = '/preview/moveable.min.js';
  return {
    name: 'slidesmith-preview-runtime',
    configureServer(dev) {
      dev.middlewares.use(url, (_req, res) => {
        res.setHeader('content-type', 'text/javascript');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  plugins: [react(), previewRuntime()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': server,
      '/deck': server,
      '/vendor': server,
      '/sample': server,
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
