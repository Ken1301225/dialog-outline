import { describe, expect, it } from 'vitest';
import { formatBoardSummary, formatUserChangesNotice } from '../src/shared/format.js';
import type { ConversationBoard } from '../src/shared/types.js';

function makeBoard(overrides: Partial<ConversationBoard> = {}): ConversationBoard {
  return {
    schemaVersion: 1,
    conversationId: 'conv-1',
    revision: 1,
    lastAgentSeenRevision: 1,
    pendingUserChanges: [],
    nextIds: { goal: 1, todo: 1, confirm: 1, fork: 1 },
    activeGoalId: null,
    goals: [],
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

describe('formatBoardSummary', () => {
  it('renders a clear empty summary when no goals exist', () => {
    const summary = formatBoardSummary(makeBoard());
    expect(summary).toContain('Dialog Outline (conv-1)');
    expect(summary).toContain('No goals tracked yet.');
  });

  it('renders goals with status, fold indicator, lineage, and item IDs', () => {
    const board = makeBoard({
      activeGoalId: 'g2',
      goals: [
        {
          id: 'g1',
          title: 'Auth architecture',
          status: 'done',
          folded: true,
          todos: [{ id: 't1', text: 'Check OAuth scopes', done: true, updatedAt: '2026-12-22T00:00:00.000Z' }],
          confirms: [{ id: 'c1', text: 'Use PKCE flow', updatedAt: '2026-12-22T00:00:00.000Z' }],
          forks: [{ id: 'f1', text: 'Passkey login', status: 'promoted', promotedGoalId: 'g2', updatedAt: '2026-12-22T00:00:00.000Z' }],
          createdAt: '2026-12-22T00:00:00.000Z',
          updatedAt: '2026-12-22T00:00:00.000Z',
        },
        {
          id: 'g2',
          title: 'Passkey login',
          status: 'active',
          folded: false,
          parentGoalId: 'g1',
          originForkId: 'f1',
          todos: [{ id: 't2', text: 'Check WebAuthn browser support', done: false, updatedAt: '2026-12-22T00:00:00.000Z' }],
          confirms: [],
          forks: [{ id: 'f2', text: 'Hardware key fallback', status: 'open', updatedAt: '2026-12-22T00:00:00.000Z' }],
          createdAt: '2026-12-22T00:00:00.000Z',
          updatedAt: '2026-12-22T00:00:00.000Z',
        },
      ],
    });

    const summary = formatBoardSummary(board);
    expect(summary).toContain('[g1] Auth architecture (done, folded)');
    expect(summary).toContain('TODO: [x] t1: Check OAuth scopes');
    expect(summary).toContain('CONFIRM: c1: Use PKCE flow');
    expect(summary).toContain('FORK: f1 (promoted -> g2): Passkey login');
    expect(summary).toContain('[g2] Passkey login (active, open, from g1/f1)');
    expect(summary).toContain('TODO: [ ] t2: Check WebAuthn browser support');
    expect(summary).toContain('FORK: f2 (open): Hardware key fallback');
  });

  it('renders plan-type CONFIRM items with PLAN badge, fold state, and URI', () => {
    const board = makeBoard({
      activeGoalId: 'g1',
      goals: [
        {
          id: 'g1',
          title: 'RL Plan',
          status: 'active',
          folded: false,
          todos: [],
          confirms: [
            {
              id: 'c1',
              text: 'Remaining confirm',
              updatedAt: '2026-12-22T00:00:00.000Z',
            },
            {
              id: 'c2',
              text: 'Post-SFT RL Plan',
              kind: 'plan',
              folded: true,
              sourceConfirmCount: 3,
              planUri: 'file:///tmp/plan.md',
              planContent: '# Post-SFT RL Plan\n- Step 1',
              updatedAt: '2026-12-22T00:00:00.000Z',
            },
          ],
          forks: [],
          createdAt: '2026-12-22T00:00:00.000Z',
          updatedAt: '2026-12-22T00:00:00.000Z',
        },
      ],
    });

    const summary = formatBoardSummary(board);
    expect(summary).toContain('CONFIRM: c1: Remaining confirm');
    expect(summary).toContain('CONFIRM [PLAN, folded]: c2: Post-SFT RL Plan');
    expect(summary).toContain('file:///tmp/plan.md');
  });

  it('renders item detail previews and groups bullets under FOLDER headers', () => {
    const board = makeBoard({
      activeGoalId: 'g1',
      goals: [
        {
          id: 'g1',
          title: 'Baseline Experiments',
          status: 'active',
          folded: false,
          groups: [
            {
              id: 'grp1',
              kind: 'todo',
              title: 'Baseline tuning & replication',
              folded: true,
              createdAt: '2026-12-25T00:00:00.000Z',
              updatedAt: '2026-12-25T00:00:00.000Z',
            },
          ],
          todos: [
            {
              id: 't1',
              text: 'Close baseline tuning gaps',
              detail: 'IQL (0.9,10), CQL w in {0.3,0.5}, MOPO lambda in {2.5,5,10}',
              detailFolded: true,
              groupId: 'grp1',
              done: false,
              updatedAt: '2026-12-25T00:00:00.000Z',
            },
            {
              id: 't2',
              text: 'Replicate Seeds 1-2 for Gated TS',
              groupId: 'grp1',
              done: true,
              updatedAt: '2026-12-25T00:00:00.000Z',
            },
            {
              id: 't3',
              text: 'Check GPU memory headroom',
              done: false,
              updatedAt: '2026-12-25T00:00:00.000Z',
            },
          ],
          confirms: [],
          forks: [],
          createdAt: '2026-12-25T00:00:00.000Z',
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
    });

    const summary = formatBoardSummary(board);
    expect(summary).toContain('FOLDER [grp1, folded]: Baseline tuning & replication');
    expect(summary).toContain('t1: Close baseline tuning gaps [detail: IQL (0.9,10)');
    expect(summary).toContain('t2: Replicate Seeds 1-2 for Gated TS');
    expect(summary).toContain('TODO: [ ] t3: Check GPU memory headroom');
  });
});

describe('formatUserChangesNotice', () => {
  it('returns empty string when there are no pending user changes', () => {
    expect(formatUserChangesNotice(makeBoard())).toBe('');
  });

  it('formats pending user changes into a concise single-block notice', () => {
    const board = makeBoard({
      revision: 3,
      lastAgentSeenRevision: 1,
      activeGoalId: 'g2',
      pendingUserChanges: [
        { revision: 2, summary: 'Checked TODO t1 ("Check OAuth scopes")', at: '2026-12-22T00:01:00.000Z' },
        { revision: 3, summary: 'Promoted FORK f1 into active GOAL g2 ("Passkey login")', at: '2026-12-22T00:02:00.000Z' },
      ],
    });

    const notice = formatUserChangesNotice(board);
    expect(notice).toContain('[Dialog Outline]');
    expect(notice).toContain('Checked TODO t1');
    expect(notice).toContain('Promoted FORK f1 into active GOAL g2');
  });
});
