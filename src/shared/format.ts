import type { ConversationBoard, GoalCard } from './types.js';

function formatGoalHeader(goal: GoalCard): string {
  const parts: string[] = [goal.status, goal.folded ? 'folded' : 'open'];
  if (goal.parentGoalId && goal.originForkId) {
    parts.push(`from ${goal.parentGoalId}/${goal.originForkId}`);
  } else if (goal.parentGoalId) {
    parts.push(`from ${goal.parentGoalId}`);
  }
  return `[${goal.id}] ${goal.title} (${parts.join(', ')})`;
}

export function formatBoardSummary(board: ConversationBoard): string {
  const lines: string[] = [`Dialog Outline (${board.conversationId}) — rev ${board.revision}`];

  if (board.goals.length === 0) {
    lines.push('No goals tracked yet.');
    return lines.join('\n');
  }

  for (const goal of board.goals) {
    const activeMark = board.activeGoalId === goal.id ? ' *' : '';
    lines.push(`${formatGoalHeader(goal)}${activeMark}`);

    for (const todo of goal.todos) {
      lines.push(`  TODO: [${todo.done ? 'x' : ' '}] ${todo.id}: ${todo.text}`);
    }
    for (const confirm of goal.confirms) {
      if (confirm.kind === 'plan') {
        const foldLabel = confirm.folded === false ? 'open' : 'folded';
        const extras: string[] = [];
        if (confirm.sourceConfirmCount !== undefined) {
          extras.push(`${confirm.sourceConfirmCount} confirms`);
        }
        if (confirm.planUri) {
          extras.push(confirm.planUri);
        }
        const suffix = extras.length > 0 ? ` (${extras.join(' -> ')})` : '';
        lines.push(`  CONFIRM [PLAN, ${foldLabel}]: ${confirm.id}: ${confirm.text}${suffix}`);
      } else {
        lines.push(`  CONFIRM: ${confirm.id}: ${confirm.text}`);
      }
    }
    for (const fork of goal.forks) {
      const statusText =
        fork.status === 'promoted' && fork.promotedGoalId
          ? `promoted -> ${fork.promotedGoalId}`
          : fork.status;
      lines.push(`  FORK: ${fork.id} (${statusText}): ${fork.text}`);
    }
  }

  return lines.join('\n');
}

export function formatUserChangesNotice(board: ConversationBoard): string {
  if (board.pendingUserChanges.length === 0) {
    return '';
  }

  const changeLines = board.pendingUserChanges.map((ev) => `- ${ev.summary}`);
  const activeGoal = board.goals.find((g) => g.id === board.activeGoalId);
  const activeHint = activeGoal ? ` Current active GOAL: [${activeGoal.id}] ${activeGoal.title}.` : '';

  return [
    `[Dialog Outline] User updated the side pane since the last turn (rev ${board.revision}).${activeHint}`,
    ...changeLines,
  ].join('\n');
}
