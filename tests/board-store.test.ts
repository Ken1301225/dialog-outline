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

  it('merges two GOALs into one, deduplicating items, preserving done TODOs, and updating lineage', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Base RL Plan' },
        {
          type: 'add_items',
          todos: ['Check batch size', 'Check reward scale'],
          confirms: ['Freeze VideoDiT'],
          forks: ['Try PMPO head', 'Compare IDQL'],
        },
        { type: 'promote_fork', goalId: 'g1', forkId: 'f1', newGoalTitle: 'PMPO Head Branch' },
        {
          type: 'add_items',
          goalId: 'g2',
          todos: ['check batch size', 'Tune KL beta'],
          confirms: ['freeze videodit', 'Use offline BC warmup'],
          forks: ['compare idql', 'Test DPO variant'],
        },
        { type: 'update_item', goalId: 'g2', kind: 'todo', itemId: 't3', done: true },
        { type: 'promote_fork', goalId: 'g2', forkId: 'f4', newGoalTitle: 'DPO Sub-branch' },
      ],
      T1,
    );

    // Merge g2 (PMPO Head Branch) back into g1 (Base RL Plan) with a combined title
    board = applyUiAction(
      board,
      {
        type: 'merge_goals',
        sourceGoalId: 'g2',
        targetGoalId: 'g1',
        mergedTitle: 'Unified RL + PMPO Plan',
      },
      T2,
    );

    expect(board.goals.map((g) => g.id)).toEqual(['g1', 'g3']);
    expect(board.activeGoalId).toBe('g1');

    const merged = board.goals[0]!;
    expect(merged).toMatchObject({
      id: 'g1',
      title: 'Unified RL + PMPO Plan',
      status: 'active',
      folded: false,
    });
    // g3 should be folded and reparented from g2 -> g1
    expect(board.goals[1]).toMatchObject({
      id: 'g3',
      folded: true,
      parentGoalId: 'g1',
    });

    // Deduplicated TODOs: "Check batch size" absorbed done=true from g2; "Tune KL beta" appended
    expect(merged.todos.map((t) => [t.text, t.done])).toEqual([
      ['Check batch size', true],
      ['Check reward scale', false],
      ['Tune KL beta', false],
    ]);

    // Deduplicated CONFIRMs
    expect(merged.confirms.map((c) => c.text)).toEqual([
      'Freeze VideoDiT',
      'Use offline BC warmup',
    ]);

    // f1 (which pointed to merged source g2) has no dangling promotedGoalId and is dismissed;
    // f2 ("Compare IDQL") deduped; f4 ("Test DPO variant") preserved with promotedGoalId -> g3
    expect(merged.forks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'f1', status: 'dismissed' }),
        expect.objectContaining({ id: 'f2', text: 'Compare IDQL', status: 'open' }),
        expect.objectContaining({ id: 'f4', text: 'Test DPO variant', status: 'promoted', promotedGoalId: 'g3' }),
      ]),
    );
    expect(merged.forks.find((f) => f.id === 'f1')?.promotedGoalId).toBeUndefined();
    expect(board.pendingUserChanges.at(-1)?.summary).toContain('Merged GOAL g2');
  });

  it('keeps merged status done when both GOALs are done and rejects merging a GOAL into itself', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Old A' },
        { type: 'update_goal', goalId: 'g1', status: 'done' },
        { type: 'start_goal', title: 'Old B' },
        { type: 'update_goal', goalId: 'g2', status: 'done' },
      ],
      T1,
    );

    expect(() =>
      applyAgentOperations(board, [{ type: 'merge_goals', sourceGoalId: 'g1', targetGoalId: 'g1' }], T2),
    ).toThrow(/itself/i);

    board = applyAgentOperations(
      board,
      [{ type: 'merge_goals', sourceGoalId: 'g2', targetGoalId: 'g1' }],
      T2,
    );
    expect(board.goals).toHaveLength(1);
    expect(board.goals[0]).toMatchObject({
      id: 'g1',
      title: 'Old A',
      status: 'done',
      folded: false,
    });
  });
});
