import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyAgentOperations, createEmptyBoard } from '../src/store/board-store.js';
import { BoardRepository, validateConversationId } from '../src/store/persistence.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-outline-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('validateConversationId', () => {
  it('accepts valid UUID and alphanumeric IDs', () => {
    expect(validateConversationId('d979cd74-e2f4-494f-8ca3-4f5247811d12')).toBe(
      'd979cd74-e2f4-494f-8ca3-4f5247811d12',
    );
    expect(validateConversationId('  conv_123-ABC  ')).toBe('conv_123-ABC');
  });

  it('rejects empty strings, traversal patterns, and invalid characters', () => {
    expect(() => validateConversationId('')).toThrow();
    expect(() => validateConversationId('../escape')).toThrow();
    expect(() => validateConversationId('a/b')).toThrow();
    expect(() => validateConversationId('a\\b')).toThrow();
    expect(() => validateConversationId('has.dot')).toThrow();
    expect(() => validateConversationId('a'.repeat(129))).toThrow();
  });
});

describe('BoardRepository', () => {
  it('saves and reloads boards atomically with no leftover temp files', () => {
    const dir = makeTempDir();
    const repo = new BoardRepository(dir);

    let board = createEmptyBoard('conv-alpha', '2026-12-22T01:00:00.000Z');
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Persistence test' },
        { type: 'add_items', todos: ['Verify atomic write'] },
      ],
      '2026-12-22T01:01:00.000Z',
    );
    repo.saveBoard(board);

    expect(repo.boardExists('conv-alpha')).toBe(true);
    const reloaded = new BoardRepository(dir).loadBoard('conv-alpha');
    expect(reloaded).toEqual(board);

    const files = fs.readdirSync(path.join(dir, 'conversations'));
    expect(files).toEqual(['conv-alpha.json']);
  });

  it('backs up corrupt JSON files and returns a clean empty board', () => {
    const dir = makeTempDir();
    const convDir = path.join(dir, 'conversations');
    fs.mkdirSync(convDir, { recursive: true });
    fs.writeFileSync(path.join(convDir, 'conv-broken.json'), '{not valid json', 'utf8');

    const repo = new BoardRepository(dir);
    const board = repo.loadBoard('conv-broken');
    expect(board.conversationId).toBe('conv-broken');
    expect(board.goals).toEqual([]);

    const files = fs.readdirSync(convDir);
    expect(files.some((f) => f.startsWith('conv-broken.json.corrupt.'))).toBe(true);
  });

  it('tracks active session ID and resolves fallback conversation cleanly', () => {
    const dir = makeTempDir();
    const repo = new BoardRepository(dir);

    expect(repo.resolveConversationId()).toEqual({
      conversationId: 'default',
      resolvedFromFallback: true,
    });

    repo.recordActiveSession('conv-live', '2026-12-22T02:00:00.000Z');
    expect(repo.getActiveSessionId()).toBe('conv-live');
    expect(repo.resolveConversationId()).toEqual({
      conversationId: 'conv-live',
      resolvedFromFallback: true,
    });
    expect(repo.resolveConversationId('conv-explicit')).toEqual({
      conversationId: 'conv-explicit',
      resolvedFromFallback: false,
    });
  });

  it('lists recent conversations sorted newest-first with active goal title and open TODO count', () => {
    const dir = makeTempDir();
    const repo = new BoardRepository(dir);

    const oldBoard = applyAgentOperations(
      createEmptyBoard('conv-old', '2026-12-22T01:00:00.000Z'),
      [
        { type: 'start_goal', title: 'Old plan' },
        { type: 'add_items', todos: ['One'] },
      ],
      '2026-12-22T01:05:00.000Z',
    );
    const newBoard = applyAgentOperations(
      createEmptyBoard('conv-new', '2026-12-22T02:00:00.000Z'),
      [
        { type: 'start_goal', title: 'New plan' },
        { type: 'add_items', todos: ['A', 'B'] },
        { type: 'update_item', kind: 'todo', itemId: 't1', done: true },
      ],
      '2026-12-22T02:05:00.000Z',
    );
    repo.saveBoard(oldBoard);
    repo.saveBoard(newBoard);

    const recent = repo.listRecentConversations(10);
    expect(recent).toEqual([
      {
        conversationId: 'conv-new',
        activeGoalTitle: 'New plan',
        goalCount: 1,
        openTodoCount: 1,
        updatedAt: '2026-12-22T02:05:00.000Z',
      },
      {
        conversationId: 'conv-old',
        activeGoalTitle: 'Old plan',
        goalCount: 1,
        openTodoCount: 1,
        updatedAt: '2026-12-22T01:05:00.000Z',
      },
    ]);
  });

  it('caches boards by mtime and invalidates when modified externally, and reads saved plan markdown', () => {
    const dir = makeTempDir();
    const repoA = new BoardRepository(dir);
    const repoB = new BoardRepository(dir);

    const b1 = applyAgentOperations(
      createEmptyBoard('conv-cache', '2026-12-25T01:00:00.000Z'),
      [{ type: 'start_goal', title: 'Initial' }],
      '2026-12-25T01:00:00.000Z',
    );
    repoA.saveBoard(b1);
    expect(repoA.loadBoard('conv-cache').goals[0]?.title).toBe('Initial');

    // External writer modifies file on disk with a newer mtime
    const b2 = applyAgentOperations(
      b1,
      [{ type: 'update_goal', goalId: 'g1', title: 'Updated externally' }],
      '2026-12-25T01:01:00.000Z',
    );
    repoB.saveBoard(b2);
    const boardFile = path.join(dir, 'conversations', 'conv-cache.json');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(boardFile, future, future);

    expect(repoA.loadBoard('conv-cache').goals[0]?.title).toBe('Updated externally');

    // Plan markdown save + read round-trip
    const uri = repoA.savePlanMarkdown('conv-cache', 'c1', '# My Plan\n- Step 1\n');
    expect(repoA.readPlanMarkdown(uri)).toBe('# My Plan\n- Step 1\n');
  });
});
