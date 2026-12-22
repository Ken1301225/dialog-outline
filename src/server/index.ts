import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDialogOutlineServer } from './mcp-server.js';

function parseDataDir(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value) return value;
    } else if (arg === '--data-dir' && argv[i + 1]) {
      return argv[i + 1]!.trim();
    }
  }
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim().length > 0) {
    return process.env.PLUGIN_DATA.trim();
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'dialog-outline');
}

async function main(): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dataDir = parseDataDir(process.argv.slice(2));
  const htmlPath = path.join(here, 'app.html');

  const server = createDialogOutlineServer({ dataDir, htmlPath });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[dialog-outline] fatal error:', err);
  process.exit(1);
});
