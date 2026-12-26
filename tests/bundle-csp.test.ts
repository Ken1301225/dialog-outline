import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { BoardPayload } from '../src/shared/types.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-outline-bundle-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Built plugin bundle (CSP & standalone execution)', () => {
  it('produces a single-file CSP-compliant dist/app.html under 10 MiB', () => {
    const htmlPath = path.join(distDir, 'app.html');
    expect(fs.existsSync(htmlPath)).toBe(true);

    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(Buffer.byteLength(html, 'utf8')).toBeGreaterThan(1000);
    // Performance budget: keep single-file UI compact for fast uncached iframe opens
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(450 * 1024);
    expect(html).toContain('<title>Dialog Outline</title>');
    expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
    // Regression guard: prevent flex-column shrinking from clipping expanded GOAL cards
    expect(html).toMatch(/\.goal-card\{[^}]*flex-shrink:0/);
    expect(html).toMatch(/\.board-content\{[^}]*min-height:0/);

    const serverBytes = fs.statSync(path.join(distDir, 'server.mjs')).size;
    expect(serverBytes).toBeLessThan(900 * 1024);
  });

  it('executes standalone bundled dist/server.mjs and dist/sync-hook.mjs end-to-end', async () => {
    const dataDir = makeTempDir();
    const serverScript = path.join(distDir, 'server.mjs');
    const hookScript = path.join(distDir, 'sync-hook.mjs');

    expect(fs.existsSync(serverScript)).toBe(true);
    expect(fs.existsSync(hookScript)).toBe(true);

    // 1. Run standalone sync-hook.mjs for SessionStart
    const sessionOut = execFileSync(process.execPath, [hookScript], {
      input: JSON.stringify({
        hookEventName: 'SessionStart',
        conversationId: 'conv-bundled-1',
      }),
      env: { ...process.env, PLUGIN_DATA: dataDir },
      encoding: 'utf8',
    });
    expect(JSON.parse(sessionOut)).toEqual({});

    // 2. Spawn standalone server.mjs over stdio from an unrelated cwd (no node_modules lookup)
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverScript, `--data-dir=${dataDir}`],
      cwd: dataDir,
    });
    const client = new Client({ name: 'bundle-test', version: '1.0.0' });
    await client.connect(transport);

    try {
      const resource = await client.readResource({ uri: 'ui://dialog-outline/app.html' });
      expect(resource.contents[0]?.mimeType).toBe('text/html;profile=mcp-app');

      const syncRes = await client.callTool({
        name: 'dialog_outline_sync',
        arguments: {
          conversationId: 'conv-bundled-1',
          operations: [
            { type: 'start_goal', title: 'Bundled E2E' },
            { type: 'add_items', todos: ['Test standalone bundle'] },
          ],
        },
      });
      expect(syncRes.isError).toBeFalsy();
      const payload = syncRes.structuredContent as BoardPayload;
      expect(payload.board.activeGoalId).toBe('g1');

      await client.callTool({
        name: 'ui_mutate',
        arguments: {
          conversationId: 'conv-bundled-1',
          action: { type: 'toggle_todo', goalId: 'g1', itemId: 't1', done: true },
        },
      });
    } finally {
      await client.close();
    }

    // 3. Run standalone sync-hook.mjs for PreInvocation (invocationNum: 0)
    const hookOut = execFileSync(process.execPath, [hookScript], {
      input: JSON.stringify({
        hookEventName: 'PreInvocation',
        conversationId: 'conv-bundled-1',
        invocationNum: 0,
      }),
      env: { ...process.env, PLUGIN_DATA: dataDir },
      encoding: 'utf8',
    });
    const parsedHook = JSON.parse(hookOut) as {
      injectSteps?: Array<{ systemMessage: { systemMessage: string } }>;
    };
    expect(parsedHook.injectSteps).toHaveLength(1);
    expect(parsedHook.injectSteps?.[0]?.systemMessage.systemMessage).toContain(
      'Checked TODO t1',
    );
  });
});
