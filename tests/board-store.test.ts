import { describe, expect, it } from 'vitest';
import {
  applyAgentOperations,
  applyUiAction,
  createEmptyBoard,
  markAgentSeen,
} from '../src/store/board-store.js';

const T1 = '2026-12-22T01:00:00.000Z';
const T2 = '2026-12-22T01:05:00.000Z';
const T3 = '2026-12-22T01:10:00.000Z';

describe('board-store', () => {
  it('starts a new GOAL unfolded and auto-folds existing cards', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(board, [{ type: 'start_goal', title: 'Auth design' }], T1);
    expect(board.activeGoalId).toBe('g1');
    expect(board.goals).toHaveLength(1);
    expect(board.goals[0]).toMatchObject({ id: 'g1', title: 'Auth design', status: 'active', folded: false });

    board = applyAgentOperations(board, [{ type: 'start_goal', title: 'Billing design' }], T2);
    expect(board.activeGoalId).toBe('g2');
    expect(board.goals[0]?.folded).toBe(true);
    expect(board.goals[0]?.status).toBe('active');
    expect(board.goals[1]).toMatchObject({ id: 'g2', title: 'Billing design', status: 'active', folded: false });
  });

  it('auto-folds a GOAL when marked done and updates activeGoalId', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'First idea' },
        { type: 'start_goal', title: 'Second idea' },
      ],
      T1,
    );
    expect(board.activeGoalId).toBe('g2');

    board = applyAgentOperations(board, [{ type: 'update_goal', status: 'done' }], T2);
    expect(board.goals[1]).toMatchObject({ id: 'g2', status: 'done', folded: true });
    expect(board.activeGoalId).toBe('g1');
  });

  it('reopening a done GOAL folds other cards and sets it active and unfolded', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'First idea' },
        { type: 'update_goal', goalId: 'g1', status: 'done' },
        { type: 'start_goal', title: 'Second idea' },
      ],
      T1,
    );
    expect(board.goals[0]).toMatchObject({ id: 'g1', status: 'done', folded: true });
    expect(board.goals[1]).toMatchObject({ id: 'g2', status: 'active', folded: false });

    board = applyUiAction(board, { type: 'set_goal_status', goalId: 'g1', status: 'active' }, T2);
    expect(board.activeGoalId).toBe('g1');
    expect(board.goals[0]).toMatchObject({ id: 'g1', status: 'active', folded: false });
    expect(board.goals[1]).toMatchObject({ id: 'g2', status: 'active', folded: true });
  });

  it('toggles manual fold without changing status, and supports fold_all / unfold_active', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Idea 1' },
        { type: 'start_goal', title: 'Idea 2' },
      ],
      T1,
    );

    board = applyUiAction(board, { type: 'toggle_fold', goalId: 'g1' }, T2);
    expect(board.goals[0]?.folded).toBe(false);
    expect(board.goals[1]?.folded).toBe(false);

    board = applyUiAction(board, { type: 'fold_all' }, T2);
    expect(board.goals.every((g) => g.folded)).toBe(true);

    board = applyUiAction(board, { type: 'unfold_active' }, T3);
    expect(board.goals[0]?.folded).toBe(true);
    expect(board.goals[1]?.folded).toBe(false);
  });

  it('adds deduplicated TODO, CONFIRM, and FORK items with sequential IDs', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Plugin design' },
        {
          type: 'add_items',
          todos: ['Check latency', 'check latency', '  Verify CSP  '],
          confirms: ['Use MCP App', 'USE MCP APP'],
          forks: ['Add shortcuts', 'add shortcuts'],
        },
      ],
      T1,
    );

    const g1 = board.goals[0]!;
    expect(g1.todos.map((t) => [t.id, t.text, t.done])).toEqual([
      ['t1', 'Check latency', false],
      ['t2', 'Verify CSP', false],
    ]);
    expect(g1.confirms.map((c) => [c.id, c.text])).toEqual([['c1', 'Use MCP App']]);
    expect(g1.forks.map((f) => [f.id, f.text, f.status])).toEqual([['f1', 'Add shortcuts', 'open']]);
  });

  it('updates and removes items cleanly', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Plugin design' },
        { type: 'add_items', todos: ['Check A', 'Check B'] },
        { type: 'update_item', kind: 'todo', itemId: 't1', done: true, text: 'Checked A' },
        { type: 'remove_item', kind: 'todo', itemId: 't2' },
      ],
      T2,
    );

    expect(board.goals[0]?.todos).toEqual([
      { id: 't1', text: 'Checked A', done: true, updatedAt: T2 },
    ]);
  });

  it('promotes a FORK into a new active GOAL with parent lineage and auto-folds parent, idempotently', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Core UX' },
        { type: 'add_items', forks: ['Keyboard shortcuts'] },
      ],
      T1,
    );

    board = applyUiAction(board, { type: 'promote_fork', goalId: 'g1', forkId: 'f1' }, T2);
    expect(board.goals).toHaveLength(2);
    expect(board.activeGoalId).toBe('g2');
    expect(board.goals[0]?.folded).toBe(true);
    expect(board.goals[0]?.forks[0]).toMatchObject({
      id: 'f1',
      status: 'promoted',
      promotedGoalId: 'g2',
    });
    expect(board.goals[1]).toMatchObject({
      id: 'g2',
      title: 'Keyboard shortcuts',
      status: 'active',
      folded: false,
      parentGoalId: 'g1',
      originForkId: 'f1',
    });

    // Re-promoting an already promoted fork focuses existing goal without duplicating
    board = applyUiAction(board, { type: 'fold_all' }, T2);
    board = applyUiAction(board, { type: 'promote_fork', goalId: 'g1', forkId: 'f1' }, T3);
    expect(board.goals).toHaveLength(2);
    expect(board.goals[1]?.folded).toBe(false);
    expect(board.goals[0]?.folded).toBe(true);
    expect(board.activeGoalId).toBe('g2');
  });

  it('deletes a GOAL, falls back activeGoalId, and resets originating fork back to open', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Core UX' },
        { type: 'add_items', forks: ['Keyboard shortcuts'] },
        { type: 'promote_fork', goalId: 'g1', forkId: 'f1' },
      ],
      T1,
    );

    board = applyUiAction(board, { type: 'delete_goal', goalId: 'g2' }, T2);
    expect(board.goals).toHaveLength(1);
    expect(board.activeGoalId).toBe('g1');
    expect(board.goals[0]?.forks[0]).toMatchObject({
      id: 'f1',
      status: 'open',
    });
    expect(board.goals[0]?.forks[0]?.promotedGoalId).toBeUndefined();
  });

  it('promotes a TODO into CONFIRM and checks it off without duplicating confirms', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Storage' },
        { type: 'add_items', todos: ['Use atomic rename'] },
      ],
      T1,
    );

    board = applyUiAction(board, { type: 'promote_todo_to_confirm', goalId: 'g1', itemId: 't1' }, T2);
    expect(board.goals[0]?.todos[0]?.done).toBe(true);
    expect(board.goals[0]?.confirms.map((c) => c.text)).toEqual(['Use atomic rename']);

    // Second promote should not duplicate confirm
    board = applyUiAction(board, { type: 'promote_todo_to_confirm', goalId: 'g1', itemId: 't1' }, T3);
    expect(board.goals[0]?.confirms).toHaveLength(1);
  });

  it('rejects operations targeting missing active goal atomically without mutating original board', () => {
    const original = createEmptyBoard('conv-1', T1);
    expect(() =>
      applyAgentOperations(original, [{ type: 'add_items', todos: ['Orphan todo'] }], T2),
    ).toThrow(/start_goal/i);
    expect(original.goals).toHaveLength(0);
    expect(original.revision).toBe(0);
  });

  it('tracks pendingUserChanges on UI edits (capped at 20) and clears them when agent sees or syncs', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(board, [{ type: 'start_goal', title: 'Sync test' }], T1);
    expect(board.lastAgentSeenRevision).toBe(board.revision);
    expect(board.pendingUserChanges).toHaveLength(0);

    for (let i = 1; i <= 25; i++) {
      board = applyUiAction(board, { type: 'add_item', goalId: 'g1', kind: 'todo', text: `Item ${i}` }, T2);
    }
    expect(board.revision).toBeGreaterThan(board.lastAgentSeenRevision);
    expect(board.pendingUserChanges).toHaveLength(20);
    expect(board.pendingUserChanges[0]?.summary).toContain('Item 6');
    expect(board.pendingUserChanges[19]?.summary).toContain('Item 25');

    const seen = markAgentSeen(board);
    expect(seen.lastAgentSeenRevision).toBe(seen.revision);
    expect(seen.pendingUserChanges).toHaveLength(0);
  });
});
