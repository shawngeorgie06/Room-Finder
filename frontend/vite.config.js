import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = path.resolve(here, '../static');

/**
 * static/reliability.js and static/engine.js stay plain UMD files: the Python
 * test-suite runs them under Node as-is. This plugin lets the app import them
 * as ES modules without a fork: it gives the UMD wrapper a local `module`
 * object and re-exports what the wrapper assigns to it.
 */
function sharedUmd() {
  return {
    name: 'room-finder-shared-umd',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (path.dirname(file) !== shared || !/^(reliability|engine)\.js$/.test(path.basename(file))) return null;
      return { code: `const module = { exports: {} };\n${code}\nexport default module.exports;\n`, map: null };
    },
  };
}

export default {
  root: here,
  base: '/static/app/',
  plugins: [sharedUmd(), svelte({ compilerOptions: { cssHash: ({ hash, css }) => `rf-${hash(css)}` } })],
  build: {
    outDir: path.resolve(here, '../static/app'),
    emptyOutDir: true,
    manifest: 'manifest.json',
    modulePreload: { polyfill: false },
    target: 'es2022',
    sourcemap: false,
    // MapLibre is one ~1.1 MB chunk (300 kB gzipped), loaded only when a map is shown.
    chunkSizeWarningLimit: 1200,
    rollupOptions: { input: path.resolve(here, 'src/main.js') },
  },
  server: { fs: { allow: [path.resolve(here, '..')] } },
  test: {
    root: here,
    include: ['test/**/*.test.js'],
    environment: 'node',
  },
};
