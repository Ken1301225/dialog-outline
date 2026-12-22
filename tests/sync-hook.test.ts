import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleHookEvent } from '../src/hook/sync-hook.js';
import { applyAgentOperations, applyUiAction, createEmptyBoard } from '../src/store/board-store.js';
import { BoardRepository } from '../src/store/persistence.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-outline-hook-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('sync-hook', () => {
  it('records active session on SessionStart and returns empty object', () => {
    const dir = makeTempDir();
    const out = handleHookEvent(
      { hookEventName: 'SessionStart', conversationId: 'conv-session-1' },
      dir,
    );
    expect(out).toEqual({});
    expect(new BoardRepository(dir).getActiveSessionId()).toBe('conv-session-1');
  });

  it('injects user changes once on PreInvocation with invocationNum === 0 and stays idempotent', () => {
    const dir = makeTempDir();
    const repo = new BoardRepository(dir);

    let board = createEmptyBoard('conv-sync', '2026-12-22T01:00:00.000Z');
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'API design' },
        { type: 'add_items', todos: ['Check pagination'] },
      ],
      '2026-12-22T01:00:00.000Z',
    );
    board = applyUiAction(
      board,
      { type: 'toggle_todo', goalId: 'g1', itemId: 't1', done: true },
      '2026-12-22T01:01:00.000Z',
    );
    repo.saveBoard(board);

    const first = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-sync', invocationNum: 0 },
      dir,
    );
    expect(first.injectSteps).toHaveLength(1);
    expect(first.injectSteps?.[0]?.systemMessage.systemMessage).toContain('[Dialog Outline]');
    expect(first.injectSteps?.[0]?.systemMessage.systemMessage).toContain('Check pagination');

    // Second invocation sees nothing new (idempotent)
    const second = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-sync', invocationNum: 0 },
      dir,
    );
    expect(second).toEqual({});
  });

  it('is a no-op on PreInvocation when invocationNum > 0 without consuming pending changes', () => {
    const dir = makeTempDir();
    const repo = new BoardRepository(dir);

    let board = applyAgentOperations(
      createEmptyBoard('conv-mid', '2026-12-22T01:00:00.000Z'),
      [{ type: 'start_goal', title: 'Caching' }],
      '2026-12-22T01:00:00.000Z',
    );
    board = applyUiAction(
      board,
      { type: 'add_item', goalId: 'g1', kind: 'fork', text: 'Redis cluster' },
      '2026-12-22T01:01:00.000Z',
    );
    repo.saveBoard(board);

    const mid = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-mid', invocationNum: 2 },
      dir,
    );
    expect(mid).toEqual({});

    // Pending changes are still intact for next turn's invocationNum === 0
    const nextTurn = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-mid', invocationNum: 0 },
      dir,
    );
    expect(nextTurn.injectSteps).toHaveLength(1);
    expect(nextTurn.injectSteps?.[0]?.systemMessage.systemMessage).toContain('Redis cluster');
  });

  it('fails open with empty object on invalid conversationId or missing dataDir', () => {
    expect(
      handleHookEvent({ hookEventName: 'PreInvocation', conversationId: '../bad', invocationNum: 0 }, ''),
    ).toEqual({});
  });
});
