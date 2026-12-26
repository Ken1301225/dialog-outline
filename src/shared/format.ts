import type {
  ConfirmItem,
  ConversationBoard,
  ForkItem,
  GoalCard,
  ItemGroup,
  ItemKind,
  TodoItem,
} from './types.js';

function formatGoalHeader(goal: GoalCard): string {
  const parts: string[] = [goal.status, goal.folded ? 'folded' : 'open'];
  if (goal.parentGoalId && goal.originForkId) {
    parts.push(`from ${goal.parentGoalId}/${goal.originForkId}`);
  } else if (goal.parentGoalId) {
    parts.push(`from ${goal.parentGoalId}`);
  }
  return `[${goal.id}] ${goal.title} (${parts.join(', ')})`;
}

function formatDetailSuffix(detail?: string): string {
  if (!detail) return '';
  const singleLine = detail.replace(/\s+/g, ' ').trim();
  if (!singleLine) return '';
  const clipped = singleLine.length > 90 ? `${singleLine.slice(0, 89)}…` : singleLine;
  return ` [detail: ${clipped}]`;
}

function formatTodoLine(todo: TodoItem, indent: string): string {
  return `${indent}TODO: [${todo.done ? 'x' : ' '}] ${todo.id}: ${todo.text}${formatDetailSuffix(todo.detail)}`;
}

function formatConfirmLine(confirm: ConfirmItem, indent: string): string {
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
    return `${indent}CONFIRM [PLAN, ${foldLabel}]: ${confirm.id}: ${confirm.text}${suffix}`;
  }
  return `${indent}CONFIRM: ${confirm.id}: ${confirm.text}${formatDetailSuffix(confirm.detail)}`;
}

function formatForkLine(fork: ForkItem, indent: string): string {
  const statusText =
    fork.status === 'promoted' && fork.promotedGoalId
      ? `promoted -> ${fork.promotedGoalId}`
      : fork.status;
  return `${indent}FORK: ${fork.id} (${statusText}): ${fork.text}${formatDetailSuffix(fork.detail)}`;
}

function formatGroupedSection<T extends { groupId?: string }>(
  goal: GoalCard,
  kind: ItemKind,
  items: T[],
  formatRow: (item: T, indent: string) => string,
): string[] {
  const groupMap = new Map<string, ItemGroup>();
  for (const g of goal.groups ?? []) {
    if (g.kind === kind) groupMap.set(g.id, g);
  }

  const lines: string[] = [];
  const emittedGroups = new Set<string>();

  for (const item of items) {
    if (item.groupId && groupMap.has(item.groupId)) {
      if (emittedGroups.has(item.groupId)) continue;
      emittedGroups.add(item.groupId);
      const group = groupMap.get(item.groupId)!;
      const members = items.filter((m) => m.groupId === group.id);
      lines.push(
        `  FOLDER [${group.id}, ${group.folded ? 'folded' : 'open'}]: ${group.title} (${members.length})`,
      );
      for (const member of members) {
        lines.push(formatRow(member, '    '));
      }
    } else {
      lines.push(formatRow(item, '  '));
    }
  }

  return lines;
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
    lines.push(...formatGroupedSection(goal, 'todo', goal.todos, formatTodoLine));
    lines.push(...formatGroupedSection(goal, 'confirm', goal.confirms, formatConfirmLine));
    lines.push(...formatGroupedSection(goal, 'fork', goal.forks, formatForkLine));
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
