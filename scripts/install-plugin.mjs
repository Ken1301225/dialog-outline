import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'dialog-outline');

function copyFileEnsuringDir(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

const filesToCopy = [
  ['plugin/plugin.json', 'plugin.json'],
  ['plugin/mcp_config.json', 'mcp_config.json'],
  ['plugin/hooks.json', 'hooks.json'],
  ['plugin/rules/AGENTS.md', 'rules/AGENTS.md'],
  ['plugin/assets/logo.svg', 'assets/logo.svg'],
  ['dist/server.mjs', 'dist/server.mjs'],
  ['dist/sync-hook.mjs', 'dist/sync-hook.mjs'],
  ['dist/app.html', 'dist/app.html'],
];

for (const [relSrc, relDest] of filesToCopy) {
  const srcPath = path.join(rootDir, relSrc);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing required build file: ${srcPath}. Run "npm run build" first.`);
  }
  copyFileEnsuringDir(srcPath, path.join(targetDir, relDest));
}

console.log(`Installed dialog-outline plugin to ${targetDir}`);
