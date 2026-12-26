import { describe, expect, it } from 'vitest';
import { computeDropIndex } from '../src/shared/reorder.js';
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

  it('inserts new items at a specified rank with add_items.insertAt while preserving order', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Ranked planning' },
        {
          type: 'add_items',
          todos: ['Low priority check', 'Final polish'],
          confirms: ['Baseline decision'],
          forks: ['Minor fork'],
        },
        // Insert high-priority items at top (index 0)
        {
          type: 'add_items',
          insertAt: 0,
          todos: ['Urgent blocker 1', 'Urgent blocker 2'],
          confirms: ['Core foundation'],
          forks: ['Major alternative'],
        },
        // Insert one item in the middle (index 2)
        {
          type: 'add_items',
          insertAt: 2,
          todos: ['Mid-priority check'],
        },
      ],
      T2,
    );

    const g1 = board.goals[0]!;
    expect(g1.todos.map((t) => t.text)).toEqual([
      'Urgent blocker 1',
      'Urgent blocker 2',
      'Mid-priority check',
      'Low priority check',
      'Final polish',
    ]);
    expect(g1.confirms.map((c) => c.text)).toEqual(['Core foundation', 'Baseline decision']);
    expect(g1.forks.map((f) => f.text)).toEqual(['Major alternative', 'Minor fork']);
  });

  it('reorders todo, confirm, and fork items via UI and agent actions and records user change', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Rerank test' },
        {
          type: 'add_items',
          todos: ['First', 'Second', 'Third'],
          confirms: ['C1', 'C2'],
          forks: ['F1', 'F2', 'F3'],
        },
      ],
      T1,
    );

    // Move third TODO (t3) to top via UI
    board = applyUiAction(
      board,
      { type: 'reorder_item', goalId: 'g1', kind: 'todo', itemId: 't3', toIndex: 0 },
      T2,
    );
    expect(board.goals[0]?.todos.map((t) => t.id)).toEqual(['t3', 't1', 't2']);
    expect(board.pendingUserChanges.at(-1)?.summary).toContain('Moved TODO t3');
    expect(board.pendingUserChanges.at(-1)?.summary).toContain('#1');

    // No-op reorder (same index) does not bump revision or add pendingUserChanges
    const revBeforeNoOp = board.revision;
    const changesBeforeNoOp = board.pendingUserChanges.length;
    board = applyUiAction(
      board,
      { type: 'reorder_item', goalId: 'g1', kind: 'todo', itemId: 't3', toIndex: 0 },
      T2,
    );
    expect(board.revision).toBe(revBeforeNoOp);
    expect(board.pendingUserChanges).toHaveLength(changesBeforeNoOp);

    // Reorder confirm and fork via agent operations (clamping out-of-range toIndex)
    board = applyAgentOperations(
      board,
      [
        { type: 'reorder_item', kind: 'confirm', itemId: 'c2', toIndex: 0 },
        { type: 'reorder_item', kind: 'fork', itemId: 'f1', toIndex: 99 },
      ],
      T3,
    );
    expect(board.goals[0]?.confirms.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(board.goals[0]?.forks.map((f) => f.id)).toEqual(['f2', 'f3', 'f1']);

    expect(() =>
      applyUiAction(
        board,
        { type: 'reorder_item', goalId: 'g1', kind: 'todo', itemId: 'missing', toIndex: 0 },
        T3,
      ),
    ).toThrow(/not found/i);
  });

  it('computes drag-and-drop target index accurately for before/after placements', () => {
    // [0:A, 1:B, 2:C, 3:D]
    expect(computeDropIndex(3, 1, 'before')).toBe(1); // D before B -> [A,D,B,C]
    expect(computeDropIndex(3, 1, 'after')).toBe(2); // D after B -> [A,B,D,C]
    expect(computeDropIndex(0, 2, 'after')).toBe(2); // A after C -> [B,C,A,D]
    expect(computeDropIndex(0, 1, 'before')).toBe(0); // A before B -> no-op (0)
    expect(computeDropIndex(1, 0, 'before')).toBe(0); // B before A -> [B,A,C,D]
    expect(computeDropIndex(2, 3, 'after')).toBe(3); // C after D -> [A,B,D,C]
  });

  it('turns selected CONFIRM bullets into a folded PLAN item and cleans only included confirms', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'RL Architecture' },
        {
          type: 'add_items',
          confirms: [
            'Keep frozen VideoDiT',
            'Attach MTP policy head',
            'Leave this separate confirm untouched',
          ],
        },
      ],
      T1,
    );

    // Consolidate ONLY c1 and c2 into a plan (c3 stays untouched!)
    board = applyUiAction(
      board,
      {
        type: 'create_plan_from_confirms',
        goalId: 'g1',
        sourceConfirmIds: ['c1', 'c2'],
        title: 'Frozen VideoDiT + MTP Plan',
        planUri: 'file:///workspace/docs/rl-plan.md',
        planContent: '# Frozen VideoDiT + MTP Plan\n\n- Keep frozen VideoDiT\n- Attach MTP policy head',
      },
      T2,
    );

    const confirms = board.goals[0]!.confirms;
    expect(confirms).toHaveLength(2);
    expect(confirms[0]).toMatchObject({ id: 'c3', text: 'Leave this separate confirm untouched' });
    expect(confirms[1]).toMatchObject({
      id: 'c4',
      text: 'Frozen VideoDiT + MTP Plan',
      kind: 'plan',
      folded: true,
      sourceConfirmCount: 2,
      planUri: 'file:///workspace/docs/rl-plan.md',
    });
    expect(board.pendingUserChanges.at(-1)?.summary).toContain('PLAN c4');

    // Toggling plan fold flips only its folded state
    board = applyUiAction(board, { type: 'toggle_confirm_fold', goalId: 'g1', itemId: 'c4' }, T3);
    expect(board.goals[0]!.confirms[1]?.folded).toBe(false);

    // Omitting sourceConfirmIds removes remaining non-plan confirms (c3) without deleting earlier plan (c4)
    board = applyAgentOperations(
      board,
      [
        {
          type: 'create_plan_from_confirms',
          goalId: 'g1',
          title: 'Follow-up Plan',
        },
      ],
      T3,
    );
    expect(board.goals[0]!.confirms.map((c) => [c.id, c.kind, c.folded])).toEqual([
      ['c4', 'plan', false],
      ['c5', 'plan', true],
    ]);
    expect(board.goals[0]!.confirms[1]?.planContent).toContain(
      'Leave this separate confirm untouched',
    );
  });

  it('stores foldable detail on todo/confirm/fork, toggles fold, and preserves detail on promote and plan', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'Experiments' },
        {
          type: 'add_items',
          todos: [
            {
              text: 'Close baseline tuning gaps (Tier 1)',
              detail: '~3.2-5.1h: IQL (0.9,10)/(0.9,3), CQL w in {0.3,0.5}, MOPO lambda in {2.5,5,10}',
            },
          ],
          confirms: [
            {
              text: 'Keep frozen VideoDiT backbone',
              detail: 'step_054000 on 1x RTX 4090 (~30 GiB free)',
            },
          ],
          forks: [
            {
              text: 'Explore Best-of-N value guidance',
              detail: 'IDQL N=16/32 batched sampling',
            },
          ],
        },
      ],
      T1,
    );

    const g1 = board.goals[0]!;
    expect(g1.todos[0]).toMatchObject({
      id: 't1',
      text: 'Close baseline tuning gaps (Tier 1)',
      detail: '~3.2-5.1h: IQL (0.9,10)/(0.9,3), CQL w in {0.3,0.5}, MOPO lambda in {2.5,5,10}',
      detailFolded: true,
    });
    expect(g1.confirms[0]?.detailFolded).toBe(true);
    expect(g1.forks[0]?.detailFolded).toBe(true);

    // Toggle detail fold via UI (does not spam pendingUserChanges)
    const changesBefore = board.pendingUserChanges.length;
    board = applyUiAction(
      board,
      { type: 'toggle_item_detail', goalId: 'g1', kind: 'todo', itemId: 't1' },
      T2,
    );
    expect(board.goals[0]!.todos[0]?.detailFolded).toBe(false);
    expect(board.pendingUserChanges).toHaveLength(changesBefore);

    // Promoting TODO to CONFIRM carries its detail over
    board = applyUiAction(
      board,
      { type: 'promote_todo_to_confirm', goalId: 'g1', itemId: 't1' },
      T2,
    );
    const promotedConfirm = board.goals[0]!.confirms.find(
      (c) => c.text === 'Close baseline tuning gaps (Tier 1)',
    );
    expect(promotedConfirm?.detail).toContain('IQL (0.9,10)');
    expect(promotedConfirm?.detailFolded).toBe(true);

    // Turning confirms into a plan preserves details in generated markdown
    board = applyUiAction(
      board,
      {
        type: 'create_plan_from_confirms',
        goalId: 'g1',
        title: 'Full Experiment Plan',
      },
      T3,
    );
    const plan = board.goals[0]!.confirms.find((c) => c.kind === 'plan')!;
    expect(plan.planContent).toContain('step_054000 on 1x RTX 4090');
    expect(plan.planContent).toContain('IQL (0.9,10)');

    // Updating detail to empty string clears detail
    board = applyUiAction(
      board,
      { type: 'update_item', goalId: 'g1', kind: 'fork', itemId: 'f1', detail: '' },
      T3,
    );
    expect(board.goals[0]!.forks[0]?.detail).toBeUndefined();
    expect(board.goals[0]!.forks[0]?.detailFolded).toBeUndefined();
  });

  it('groups bullets into a folded folder without modifying original bullets, and supports rename/remove/ungroup/merge', () => {
    let board = createEmptyBoard('conv-1', T1);
    board = applyAgentOperations(
      board,
      [
        { type: 'start_goal', title: 'RL Sweeps' },
        {
          type: 'add_items',
          todos: [
            { text: 'Check dataset split', detail: 'seed 0' },
            { text: 'Tune IQL expectile', detail: 'tau in {0.7, 0.9}' },
            'Run evaluation script',
            { text: 'Tune CQL weight', detail: 'w in {0.3, 0.5}' },
          ],
        },
        { type: 'update_item', kind: 'todo', itemId: 't2', done: true },
      ],
      T1,
    );

    const origT2 = structuredClone(board.goals[0]!.todos.find((t) => t.id === 't2')!);
    const origT4 = structuredClone(board.goals[0]!.todos.find((t) => t.id === 't4')!);

    // Group t2 and t4 into a folder via UI
    board = applyUiAction(
      board,
      {
        type: 'group_items',
        goalId: 'g1',
        kind: 'todo',
        itemIds: ['t2', 't4'],
        title: 'Offline RL hyperparameter sweeps',
      },
      T2,
    );

    const g1 = board.goals[0]!;
    expect(g1.groups).toHaveLength(1);
    expect(g1.groups?.[0]).toMatchObject({
      id: 'grp1',
      kind: 'todo',
      title: 'Offline RL hyperparameter sweeps',
      folded: true,
    });
    // Contiguous starting at earliest selected index (index 1): [t1, t2, t4, t3]
    expect(g1.todos.map((t) => t.id)).toEqual(['t1', 't2', 't4', 't3']);

    // Original bullets are completely unchanged except for groupId!
    const afterT2 = g1.todos.find((t) => t.id === 't2')!;
    const afterT4 = g1.todos.find((t) => t.id === 't4')!;
    expect({ ...afterT2, groupId: undefined }).toMatchObject({
      id: origT2.id,
      text: origT2.text,
      detail: origT2.detail,
      done: origT2.done,
    });
    expect({ ...afterT4, groupId: undefined }).toMatchObject({
      id: origT4.id,
      text: origT4.text,
      detail: origT4.detail,
      done: origT4.done,
    });
    expect(afterT2.groupId).toBe('grp1');
    expect(afterT4.groupId).toBe('grp1');
    expect(board.pendingUserChanges.at(-1)?.summary).toContain('Grouped 2 TODO');

    // Toggle fold and rename folder
    board = applyUiAction(board, { type: 'toggle_group_fold', goalId: 'g1', groupId: 'grp1' }, T2);
    expect(board.goals[0]!.groups?.[0]?.folded).toBe(false);
    board = applyUiAction(
      board,
      { type: 'rename_group', goalId: 'g1', groupId: 'grp1', title: 'RL Sweeps (IQL & CQL)' },
      T2,
    );
    expect(board.goals[0]!.groups?.[0]?.title).toBe('RL Sweeps (IQL & CQL)');

    // Remove one item from folder
    board = applyUiAction(
      board,
      { type: 'remove_from_group', goalId: 'g1', kind: 'todo', itemId: 't4' },
      T3,
    );
    expect(board.goals[0]!.todos.find((t) => t.id === 't4')?.groupId).toBeUndefined();
    expect(board.goals[0]!.groups).toHaveLength(1);

    // Ungroup dissolves folder while preserving original bullets
    board = applyUiAction(board, { type: 'ungroup_items', goalId: 'g1', groupId: 'grp1' }, T3);
    expect(board.goals[0]!.groups).toHaveLength(0);
    expect(board.goals[0]!.todos.every((t) => t.groupId === undefined)).toBe(true);
    expect(board.goals[0]!.todos).toHaveLength(4);

    // Deleting last member of a folder auto-prunes the empty folder
    board = applyAgentOperations(
      board,
      [
        {
          type: 'group_items',
          kind: 'todo',
          itemIds: ['t2'],
          title: 'Single-item folder',
        },
        { type: 'remove_item', kind: 'todo', itemId: 't2' },
      ],
      T3,
    );
    expect(board.goals[0]!.groups).toHaveLength(0);
  });
});
