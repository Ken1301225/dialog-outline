import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const cjsShimBanner =
  "import { createRequire as __dialogOutlineCreateRequire } from 'node:module'; const require = __dialogOutlineCreateRequire(import.meta.url);";

await Promise.all([
  build({
    entryPoints: [path.join(rootDir, 'src/server/index.ts')],
    outfile: path.join(rootDir, 'dist/server.mjs'),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    sourcemap: false,
    banner: { js: cjsShimBanner },
  }),
  build({
    entryPoints: [path.join(rootDir, 'src/hook/sync-hook.ts')],
    outfile: path.join(rootDir, 'dist/sync-hook.mjs'),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    sourcemap: false,
  }),
]);

console.log('Built minified dist/server.mjs and dist/sync-hook.mjs');
