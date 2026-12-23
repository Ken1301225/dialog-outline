import type {
  AgentOperation,
  ConversationBoard,
  GoalCard,
  ItemKind,
  UiAction,
} from '../shared/types.js';

const MAX_PENDING_USER_CHANGES = 20;

export function createEmptyBoard(
  conversationId: string,
  now: string = new Date().toISOString(),
): ConversationBoard {
  return {
    schemaVersion: 1,
    conversationId,
    revision: 0,
    lastAgentSeenRevision: 0,
    pendingUserChanges: [],
    nextIds: { goal: 1, todo: 1, confirm: 1, fork: 1 },
    activeGoalId: null,
    goals: [],
    updatedAt: now,
  };
}

function normalizeText(raw: string): string {
  return raw.trim();
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function foldAllGoals(board: ConversationBoard): void {
  for (const goal of board.goals) {
    goal.folded = true;
  }
}

function resolveTargetGoal(board: ConversationBoard, goalId?: string): GoalCard {
  const id = goalId ?? board.activeGoalId;
  if (!id) {
    throw new Error('No active GOAL exists yet. Call start_goal first to create one.');
  }
  const goal = board.goals.find((g) => g.id === id);
  if (!goal) {
    throw new Error(`GOAL "${id}" was not found.`);
  }
  return goal;
}

function pickFallbackActiveGoalId(board: ConversationBoard): string | null {
  for (let i = board.goals.length - 1; i >= 0; i--) {
    const goal = board.goals[i];
    if (goal && goal.status === 'active') {
      return goal.id;
    }
  }
  return null;
}

function createGoalCard(
  board: ConversationBoard,
  title: string,
  now: string,
  lineage?: { parentGoalId: string; originForkId: string },
): GoalCard {
  const cleanTitle = normalizeText(title);
  if (!cleanTitle) {
    throw new Error('GOAL title cannot be empty.');
  }

  foldAllGoals(board);
  const id = `g${board.nextIds.goal++}`;
  const card: GoalCard = {
    id,
    title: cleanTitle,
    status: 'active',
    folded: false,
    ...(lineage ? { parentGoalId: lineage.parentGoalId, originForkId: lineage.originForkId } : {}),
    todos: [],
    confirms: [],
    forks: [],
    createdAt: now,
    updatedAt: now,
  };
  board.goals.push(card);
  board.activeGoalId = id;
  return card;
}

function clampInsertIndex(index: number | undefined, length: number): number {
  if (index === undefined || Number.isNaN(index)) {
    return length;
  }
  return Math.max(0, Math.min(Math.trunc(index), length));
}

function addItemToGoal(
  board: ConversationBoard,
  goal: GoalCard,
  kind: ItemKind,
  rawText: string,
  now: string,
  insertIndex?: number,
): { added: boolean; id?: string; text: string } {
  const text = normalizeText(rawText);
  if (!text) {
    return { added: false, text: '' };
  }
  const key = normalizeKey(text);

  if (kind === 'todo') {
    if (goal.todos.some((t) => normalizeKey(t.text) === key)) {
      return { added: false, text };
    }
    const id = `t${board.nextIds.todo++}`;
    const pos = clampInsertIndex(insertIndex, goal.todos.length);
    goal.todos.splice(pos, 0, { id, text, done: false, updatedAt: now });
    goal.updatedAt = now;
    return { added: true, id, text };
  }

  if (kind === 'confirm') {
    if (goal.confirms.some((c) => normalizeKey(c.text) === key)) {
      return { added: false, text };
    }
    const id = `c${board.nextIds.confirm++}`;
    const pos = clampInsertIndex(insertIndex, goal.confirms.length);
    goal.confirms.splice(pos, 0, { id, text, updatedAt: now });
    goal.updatedAt = now;
    return { added: true, id, text };
  }

  if (goal.forks.some((f) => normalizeKey(f.text) === key)) {
    return { added: false, text };
  }
  const id = `f${board.nextIds.fork++}`;
  const pos = clampInsertIndex(insertIndex, goal.forks.length);
  goal.forks.splice(pos, 0, { id, text, status: 'open', updatedAt: now });
  goal.updatedAt = now;
  return { added: true, id, text };
}

function reorderItemInternal(
  goal: GoalCard,
  kind: ItemKind,
  itemId: string,
  toIndex: number,
  now: string,
): { moved: boolean; fromIndex: number; toIndex: number; text: string } {
  const list: Array<{ id: string; text: string; updatedAt: string }> =
    kind === 'todo' ? goal.todos : kind === 'confirm' ? goal.confirms : goal.forks;
  const fromIndex = list.findIndex((item) => item.id === itemId);
  if (fromIndex === -1) {
    throw new Error(`${kind.toUpperCase()} "${itemId}" not found in GOAL "${goal.id}".`);
  }
  const maxIndex = Math.max(0, list.length - 1);
  const clampedTarget = Math.max(0, Math.min(Math.trunc(toIndex), maxIndex));
  const targetItem = list[fromIndex]!;
  if (fromIndex === clampedTarget) {
    return { moved: false, fromIndex, toIndex: clampedTarget, text: targetItem.text };
  }
  const [removed] = list.splice(fromIndex, 1);
  if (removed) {
    removed.updatedAt = now;
    list.splice(clampedTarget, 0, removed);
  }
  goal.updatedAt = now;
  return { moved: true, fromIndex, toIndex: clampedTarget, text: targetItem.text };
}

function buildDefaultPlanMarkdown(
  goal: GoalCard,
  title: string,
  includedTexts: string[],
): string {
  const lines = [`# ${title}`, '', `_From GOAL [${goal.id}]: ${goal.title}_`];
  if (includedTexts.length > 0) {
    lines.push('', '## Confirmed Decisions', ...includedTexts.map((t) => `- ${t}`));
  }
  return `${lines.join('\n')}\n`;
}

function createPlanFromConfirmsInternal(
  board: ConversationBoard,
  goal: GoalCard,
  params: {
    sourceConfirmIds?: string[];
    title: string;
    planUri?: string;
    planContent?: string;
    insertAt?: number;
  },
  now: string,
): { planId: string; title: string; removedCount: number } {
  const cleanTitle = normalizeText(params.title);
  if (!cleanTitle) {
    throw new Error('Plan title cannot be empty.');
  }

  const matchedIds = new Set<string>();
  const matchedTexts: string[] = [];

  if (params.sourceConfirmIds !== undefined) {
    for (const rawId of params.sourceConfirmIds) {
      const item = goal.confirms.find((c) => c.id === rawId);
      if (!item) {
        throw new Error(`CONFIRM "${rawId}" not found in GOAL "${goal.id}".`);
      }
      if (!matchedIds.has(item.id)) {
        matchedIds.add(item.id);
        matchedTexts.push(item.text);
      }
    }
  } else {
    for (const item of goal.confirms) {
      if (item.kind !== 'plan') {
        matchedIds.add(item.id);
        matchedTexts.push(item.text);
      }
    }
  }

  const cleanContent = params.planContent?.trim();
  if (matchedIds.size === 0 && !cleanContent) {
    throw new Error('Select at least one CONFIRM bullet or provide planContent to create a plan.');
  }

  // Remove ONLY the CONFIRM bullets that were added to the plan
  if (matchedIds.size > 0) {
    goal.confirms = goal.confirms.filter((c) => !matchedIds.has(c.id));
  }

  const planId = `c${board.nextIds.confirm++}`;
  const planContent = cleanContent
    ? `${cleanContent}\n`
    : buildDefaultPlanMarkdown(goal, cleanTitle, matchedTexts);
  const pos = clampInsertIndex(params.insertAt, goal.confirms.length);

  goal.confirms.splice(pos, 0, {
    id: planId,
    text: cleanTitle,
    kind: 'plan',
    folded: true,
    sourceConfirmCount: matchedIds.size,
    ...(params.planUri ? { planUri: params.planUri } : {}),
    planContent,
    updatedAt: now,
  });
  goal.updatedAt = now;

  return { planId, title: cleanTitle, removedCount: matchedIds.size };
}

function promoteForkInternal(
  board: ConversationBoard,
  sourceGoal: GoalCard,
  forkId: string,
  now: string,
  newGoalTitle?: string,
): { targetGoal: GoalCard; reused: boolean } {
  const fork = sourceGoal.forks.find((f) => f.id === forkId);
  if (!fork) {
    throw new Error(`FORK "${forkId}" was not found in GOAL "${sourceGoal.id}".`);
  }

  if (fork.promotedGoalId) {
    const existing = board.goals.find((g) => g.id === fork.promotedGoalId);
    if (existing) {
      foldAllGoals(board);
      existing.status = 'active';
      existing.folded = false;
      existing.updatedAt = now;
      board.activeGoalId = existing.id;
      return { targetGoal: existing, reused: true };
    }
  }

  const title = newGoalTitle && normalizeText(newGoalTitle) ? normalizeText(newGoalTitle) : fork.text;
  const created = createGoalCard(board, title, now, {
    parentGoalId: sourceGoal.id,
    originForkId: fork.id,
  });
  fork.status = 'promoted';
  fork.promotedGoalId = created.id;
  fork.updatedAt = now;
  sourceGoal.updatedAt = now;
  return { targetGoal: created, reused: false };
}

const FORK_STATUS_RANK: Record<'dismissed' | 'open' | 'promoted', number> = {
  dismissed: 0,
  open: 1,
  promoted: 2,
};

function mergeGoalsInternal(
  board: ConversationBoard,
  sourceGoalId: string,
  targetGoalId: string,
  now: string,
  mergedTitle?: string,
): { sourceTitle: string; targetGoal: GoalCard } {
  if (sourceGoalId === targetGoalId) {
    throw new Error('Cannot merge a GOAL into itself.');
  }
  const sourceIndex = board.goals.findIndex((g) => g.id === sourceGoalId);
  if (sourceIndex === -1) {
    throw new Error(`Source GOAL "${sourceGoalId}" was not found.`);
  }
  const target = board.goals.find((g) => g.id === targetGoalId);
  if (!target) {
    throw new Error(`Target GOAL "${targetGoalId}" was not found.`);
  }
  const source = board.goals[sourceIndex]!;

  if (mergedTitle !== undefined) {
    const cleanTitle = normalizeText(mergedTitle);
    if (!cleanTitle) {
      throw new Error('Merged GOAL title cannot be empty.');
    }
    target.title = cleanTitle;
  }

  // Merge TODOs (dedupe by normalized text, preserving completed state)
  for (const todo of source.todos) {
    const key = normalizeKey(todo.text);
    const existing = target.todos.find((t) => normalizeKey(t.text) === key);
    if (existing) {
      if (todo.done && !existing.done) {
        existing.done = true;
        existing.updatedAt = now;
      }
    } else {
      const id = target.todos.some((t) => t.id === todo.id)
        ? `t${board.nextIds.todo++}`
        : todo.id;
      target.todos.push({ ...todo, id, updatedAt: now });
    }
  }

  // Merge CONFIRMs (dedupe by normalized text)
  for (const confirm of source.confirms) {
    const key = normalizeKey(confirm.text);
    if (!target.confirms.some((c) => normalizeKey(c.text) === key)) {
      const id = target.confirms.some((c) => c.id === confirm.id)
        ? `c${board.nextIds.confirm++}`
        : confirm.id;
      target.confirms.push({ ...confirm, id, updatedAt: now });
    }
  }

  // Clean up any fork inside target that spawned source (no longer a separate branch)
  for (const fork of target.forks) {
    if (fork.promotedGoalId === source.id) {
      fork.status = 'dismissed';
      delete fork.promotedGoalId;
      fork.updatedAt = now;
    }
  }

  // Merge FORKs (skip self-loop forks pointing to target, dedupe by normalized text)
  for (const fork of source.forks) {
    if (fork.promotedGoalId === target.id) {
      continue;
    }
    const key = normalizeKey(fork.text);
    const existing = target.forks.find((f) => normalizeKey(f.text) === key);
    if (existing) {
      if (FORK_STATUS_RANK[fork.status] > FORK_STATUS_RANK[existing.status]) {
        existing.status = fork.status;
        if (fork.status === 'promoted' && fork.promotedGoalId && fork.promotedGoalId !== target.id) {
          existing.promotedGoalId = fork.promotedGoalId;
        } else {
          delete existing.promotedGoalId;
        }
        existing.updatedAt = now;
      }
    } else {
      const id = target.forks.some((f) => f.id === fork.id)
        ? `f${board.nextIds.fork++}`
        : fork.id;
      const cloned = { ...fork, id, updatedAt: now };
      if (cloned.promotedGoalId === source.id || cloned.promotedGoalId === target.id) {
        cloned.status = 'dismissed';
        delete cloned.promotedGoalId;
      }
      target.forks.push(cloned);
    }
  }

  // Clear self-lineage if target was branched from source
  if (target.parentGoalId === source.id) {
    delete target.parentGoalId;
    delete target.originForkId;
  }

  // Remove source goal
  board.goals.splice(sourceIndex, 1);

  // Reparent remaining goals and re-point forks referencing source -> target
  for (const goal of board.goals) {
    if (goal.id !== target.id && goal.parentGoalId === source.id) {
      goal.parentGoalId = target.id;
      goal.updatedAt = now;
    }
    if (goal.id !== target.id) {
      for (const fork of goal.forks) {
        if (fork.promotedGoalId === source.id) {
          fork.promotedGoalId = target.id;
          fork.updatedAt = now;
        }
      }
    }
  }

  // Resolve merged status, folding, and activeGoalId
  const becomesActive = source.status === 'active' || target.status === 'active';
  if (becomesActive) {
    foldAllGoals(board);
    target.status = 'active';
    target.folded = false;
    board.activeGoalId = target.id;
  } else {
    target.status = 'done';
    target.folded = false;
    if (board.activeGoalId === source.id) {
      board.activeGoalId = pickFallbackActiveGoalId(board);
    }
  }
  target.updatedAt = now;

  return { sourceTitle: source.title, targetGoal: target };
}

function applySingleAgentOperation(
  board: ConversationBoard,
  op: AgentOperation,
  now: string,
): void {
  switch (op.type) {
    case 'start_goal': {
      createGoalCard(board, op.title, now);
      return;
    }

    case 'update_goal': {
      const goal = resolveTargetGoal(board, op.goalId);
      if (op.title !== undefined) {
        const clean = normalizeText(op.title);
        if (!clean) throw new Error('GOAL title cannot be empty.');
        goal.title = clean;
      }
      if (op.status !== undefined) {
        if (op.status === 'done') {
          goal.status = 'done';
          goal.folded = true;
          if (board.activeGoalId === goal.id) {
            board.activeGoalId = pickFallbackActiveGoalId(board);
          }
        } else {
          foldAllGoals(board);
          goal.status = 'active';
          goal.folded = false;
          board.activeGoalId = goal.id;
        }
      }
      if (op.folded !== undefined) {
        goal.folded = op.folded;
      }
      goal.updatedAt = now;
      return;
    }

    case 'add_items': {
      const goal = resolveTargetGoal(board, op.goalId);
      let todoOffset = 0;
      for (const text of op.todos ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + todoOffset : undefined;
        const res = addItemToGoal(board, goal, 'todo', text, now, idx);
        if (res.added) todoOffset += 1;
      }
      let confirmOffset = 0;
      for (const text of op.confirms ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + confirmOffset : undefined;
        const res = addItemToGoal(board, goal, 'confirm', text, now, idx);
        if (res.added) confirmOffset += 1;
      }
      let forkOffset = 0;
      for (const text of op.forks ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + forkOffset : undefined;
        const res = addItemToGoal(board, goal, 'fork', text, now, idx);
        if (res.added) forkOffset += 1;
      }
      return;
    }

    case 'update_item': {
      const goal = resolveTargetGoal(board, op.goalId);
      if (op.kind === 'todo') {
        const item = goal.todos.find((t) => t.id === op.itemId);
        if (!item) throw new Error(`TODO "${op.itemId}" not found in GOAL "${goal.id}".`);
        if (op.text !== undefined) {
          const clean = normalizeText(op.text);
          if (!clean) throw new Error('TODO text cannot be empty.');
          item.text = clean;
        }
        if (op.done !== undefined) item.done = op.done;
        item.updatedAt = now;
      } else if (op.kind === 'confirm') {
        const item = goal.confirms.find((c) => c.id === op.itemId);
        if (!item) throw new Error(`CONFIRM "${op.itemId}" not found in GOAL "${goal.id}".`);
        if (op.text !== undefined) {
          const clean = normalizeText(op.text);
          if (!clean) throw new Error('CONFIRM text cannot be empty.');
          item.text = clean;
        }
        item.updatedAt = now;
      } else {
        const item = goal.forks.find((f) => f.id === op.itemId);
        if (!item) throw new Error(`FORK "${op.itemId}" not found in GOAL "${goal.id}".`);
        if (op.text !== undefined) {
          const clean = normalizeText(op.text);
          if (!clean) throw new Error('FORK text cannot be empty.');
          item.text = clean;
        }
        if (op.forkStatus !== undefined) {
          item.status = op.forkStatus;
          if (op.forkStatus !== 'promoted') {
            delete item.promotedGoalId;
          }
        }
        item.updatedAt = now;
      }
      goal.updatedAt = now;
      return;
    }

    case 'remove_item': {
      const goal = resolveTargetGoal(board, op.goalId);
      if (op.kind === 'todo') {
        const idx = goal.todos.findIndex((t) => t.id === op.itemId);
        if (idx === -1) throw new Error(`TODO "${op.itemId}" not found in GOAL "${goal.id}".`);
        goal.todos.splice(idx, 1);
      } else if (op.kind === 'confirm') {
        const idx = goal.confirms.findIndex((c) => c.id === op.itemId);
        if (idx === -1) throw new Error(`CONFIRM "${op.itemId}" not found in GOAL "${goal.id}".`);
        goal.confirms.splice(idx, 1);
      } else {
        const idx = goal.forks.findIndex((f) => f.id === op.itemId);
        if (idx === -1) throw new Error(`FORK "${op.itemId}" not found in GOAL "${goal.id}".`);
        goal.forks.splice(idx, 1);
      }
      goal.updatedAt = now;
      return;
    }

    case 'promote_fork': {
      const goal = resolveTargetGoal(board, op.goalId);
      promoteForkInternal(board, goal, op.forkId, now, op.newGoalTitle);
      return;
    }

    case 'merge_goals': {
      mergeGoalsInternal(board, op.sourceGoalId, op.targetGoalId, now, op.mergedTitle);
      return;
    }

    case 'reorder_item': {
      const goal = resolveTargetGoal(board, op.goalId);
      reorderItemInternal(goal, op.kind, op.itemId, op.toIndex, now);
      return;
    }

    case 'create_plan_from_confirms': {
      const goal = resolveTargetGoal(board, op.goalId);
      createPlanFromConfirmsInternal(
        board,
        goal,
        {
          sourceConfirmIds: op.sourceConfirmIds,
          title: op.title,
          planUri: op.planUri,
          planContent: op.planContent,
          insertAt: op.insertAt,
        },
        now,
      );
      return;
    }
  }
}

export function applyAgentOperations(
  board: ConversationBoard,
  operations: AgentOperation[],
  now: string = new Date().toISOString(),
): ConversationBoard {
  const next = structuredClone(board);
  for (const op of operations) {
    applySingleAgentOperation(next, op, now);
  }
  if (operations.length > 0) {
    next.revision += 1;
    next.updatedAt = now;
  }
  next.lastAgentSeenRevision = next.revision;
  next.pendingUserChanges = [];
  return next;
}

function recordUserChange(board: ConversationBoard, summary: string, now: string): void {
  board.revision += 1;
  board.updatedAt = now;
  board.pendingUserChanges.push({ revision: board.revision, summary, at: now });
  if (board.pendingUserChanges.length > MAX_PENDING_USER_CHANGES) {
    board.pendingUserChanges.splice(0, board.pendingUserChanges.length - MAX_PENDING_USER_CHANGES);
  }
}

export function applyUiAction(
  board: ConversationBoard,
  action: UiAction,
  now: string = new Date().toISOString(),
): ConversationBoard {
  const next = structuredClone(board);

  switch (action.type) {
    case 'create_goal': {
      const card = createGoalCard(next, action.title, now);
      recordUserChange(next, `Started GOAL ${card.id} ("${card.title}")`, now);
      return next;
    }

    case 'rename_goal': {
      const goal = resolveTargetGoal(next, action.goalId);
      const clean = normalizeText(action.title);
      if (!clean) throw new Error('GOAL title cannot be empty.');
      goal.title = clean;
      goal.updatedAt = now;
      recordUserChange(next, `Renamed GOAL ${goal.id} to "${goal.title}"`, now);
      return next;
    }

    case 'toggle_fold': {
      const goal = resolveTargetGoal(next, action.goalId);
      goal.folded = !goal.folded;
      goal.updatedAt = now;
      next.revision += 1;
      next.updatedAt = now;
      return next;
    }

    case 'fold_all': {
      foldAllGoals(next);
      next.revision += 1;
      next.updatedAt = now;
      return next;
    }

    case 'unfold_active': {
      foldAllGoals(next);
      const target =
        next.goals.find((g) => g.id === next.activeGoalId) ?? next.goals[next.goals.length - 1];
      if (target) {
        target.folded = false;
      }
      next.revision += 1;
      next.updatedAt = now;
      return next;
    }

    case 'set_goal_status': {
      const goal = resolveTargetGoal(next, action.goalId);
      if (action.status === 'done') {
        goal.status = 'done';
        goal.folded = true;
        if (next.activeGoalId === goal.id) {
          next.activeGoalId = pickFallbackActiveGoalId(next);
        }
        goal.updatedAt = now;
        recordUserChange(next, `Marked GOAL ${goal.id} ("${goal.title}") as done`, now);
      } else {
        foldAllGoals(next);
        goal.status = 'active';
        goal.folded = false;
        next.activeGoalId = goal.id;
        goal.updatedAt = now;
        recordUserChange(next, `Reopened GOAL ${goal.id} ("${goal.title}")`, now);
      }
      return next;
    }

    case 'delete_goal': {
      const idx = next.goals.findIndex((g) => g.id === action.goalId);
      if (idx === -1) throw new Error(`GOAL "${action.goalId}" was not found.`);
      const [removed] = next.goals.splice(idx, 1);
      if (next.activeGoalId === action.goalId) {
        next.activeGoalId = pickFallbackActiveGoalId(next);
      }
      for (const goal of next.goals) {
        for (const fork of goal.forks) {
          if (fork.promotedGoalId === action.goalId) {
            fork.status = 'open';
            delete fork.promotedGoalId;
            fork.updatedAt = now;
          }
        }
      }
      recordUserChange(next, `Deleted GOAL ${action.goalId} ("${removed?.title ?? ''}")`, now);
      return next;
    }

    case 'add_item': {
      const goal = resolveTargetGoal(next, action.goalId);
      const res = addItemToGoal(next, goal, action.kind, action.text, now);
      if (res.added) {
        const label = action.kind.toUpperCase();
        recordUserChange(
          next,
          `Added ${label} ${res.id} ("${res.text}") to GOAL ${goal.id}`,
          now,
        );
      }
      return next;
    }

    case 'update_item': {
      const goal = resolveTargetGoal(next, action.goalId);
      const clean = normalizeText(action.text);
      if (!clean) throw new Error('Item text cannot be empty.');
      if (action.kind === 'todo') {
        const item = goal.todos.find((t) => t.id === action.itemId);
        if (!item) throw new Error(`TODO "${action.itemId}" not found.`);
        item.text = clean;
        item.updatedAt = now;
      } else if (action.kind === 'confirm') {
        const item = goal.confirms.find((c) => c.id === action.itemId);
        if (!item) throw new Error(`CONFIRM "${action.itemId}" not found.`);
        item.text = clean;
        item.updatedAt = now;
      } else {
        const item = goal.forks.find((f) => f.id === action.itemId);
        if (!item) throw new Error(`FORK "${action.itemId}" not found.`);
        item.text = clean;
        item.updatedAt = now;
      }
      goal.updatedAt = now;
      recordUserChange(
        next,
        `Edited ${action.kind.toUpperCase()} ${action.itemId} to "${clean}" in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'toggle_todo': {
      const goal = resolveTargetGoal(next, action.goalId);
      const item = goal.todos.find((t) => t.id === action.itemId);
      if (!item) throw new Error(`TODO "${action.itemId}" not found.`);
      item.done = action.done !== undefined ? action.done : !item.done;
      item.updatedAt = now;
      goal.updatedAt = now;
      recordUserChange(
        next,
        `${item.done ? 'Checked' : 'Unchecked'} TODO ${item.id} ("${item.text}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'promote_todo_to_confirm': {
      const goal = resolveTargetGoal(next, action.goalId);
      const item = goal.todos.find((t) => t.id === action.itemId);
      if (!item) throw new Error(`TODO "${action.itemId}" not found.`);
      item.done = true;
      item.updatedAt = now;
      const confirmText =
        action.confirmText && normalizeText(action.confirmText)
          ? normalizeText(action.confirmText)
          : item.text;
      const added = addItemToGoal(next, goal, 'confirm', confirmText, now);
      goal.updatedAt = now;
      recordUserChange(
        next,
        added.added
          ? `Resolved TODO ${item.id} into CONFIRM ${added.id} ("${added.text}") in GOAL ${goal.id}`
          : `Checked TODO ${item.id} ("${item.text}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'delete_item': {
      const goal = resolveTargetGoal(next, action.goalId);
      let removedText = '';
      if (action.kind === 'todo') {
        const idx = goal.todos.findIndex((t) => t.id === action.itemId);
        if (idx === -1) throw new Error(`TODO "${action.itemId}" not found.`);
        removedText = goal.todos[idx]?.text ?? '';
        goal.todos.splice(idx, 1);
      } else if (action.kind === 'confirm') {
        const idx = goal.confirms.findIndex((c) => c.id === action.itemId);
        if (idx === -1) throw new Error(`CONFIRM "${action.itemId}" not found.`);
        removedText = goal.confirms[idx]?.text ?? '';
        goal.confirms.splice(idx, 1);
      } else {
        const idx = goal.forks.findIndex((f) => f.id === action.itemId);
        if (idx === -1) throw new Error(`FORK "${action.itemId}" not found.`);
        removedText = goal.forks[idx]?.text ?? '';
        goal.forks.splice(idx, 1);
      }
      goal.updatedAt = now;
      recordUserChange(
        next,
        `Removed ${action.kind.toUpperCase()} ${action.itemId} ("${removedText}") from GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'promote_fork': {
      const goal = resolveTargetGoal(next, action.goalId);
      const { targetGoal, reused } = promoteForkInternal(
        next,
        goal,
        action.forkId,
        now,
        action.newGoalTitle,
      );
      recordUserChange(
        next,
        reused
          ? `Switched to promoted GOAL ${targetGoal.id} ("${targetGoal.title}") from FORK ${action.forkId}`
          : `Promoted FORK ${action.forkId} into active GOAL ${targetGoal.id} ("${targetGoal.title}")`,
        now,
      );
      return next;
    }

    case 'dismiss_fork': {
      const goal = resolveTargetGoal(next, action.goalId);
      const fork = goal.forks.find((f) => f.id === action.forkId);
      if (!fork) throw new Error(`FORK "${action.forkId}" not found.`);
      fork.status = fork.status === 'dismissed' ? 'open' : 'dismissed';
      delete fork.promotedGoalId;
      fork.updatedAt = now;
      goal.updatedAt = now;
      recordUserChange(
        next,
        `${fork.status === 'dismissed' ? 'Dismissed' : 'Reopened'} FORK ${fork.id} ("${fork.text}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'merge_goals': {
      const { sourceTitle, targetGoal } = mergeGoalsInternal(
        next,
        action.sourceGoalId,
        action.targetGoalId,
        now,
        action.mergedTitle,
      );
      recordUserChange(
        next,
        `Merged GOAL ${action.sourceGoalId} ("${sourceTitle}") into GOAL ${targetGoal.id} ("${targetGoal.title}")`,
        now,
      );
      return next;
    }

    case 'reorder_item': {
      const goal = resolveTargetGoal(next, action.goalId);
      const res = reorderItemInternal(goal, action.kind, action.itemId, action.toIndex, now);
      if (res.moved) {
        recordUserChange(
          next,
          `Moved ${action.kind.toUpperCase()} ${action.itemId} ("${res.text}") to #${res.toIndex + 1} in GOAL ${goal.id}`,
          now,
        );
      }
      return next;
    }

    case 'create_plan_from_confirms': {
      const goal = resolveTargetGoal(next, action.goalId);
      const res = createPlanFromConfirmsInternal(
        next,
        goal,
        {
          sourceConfirmIds: action.sourceConfirmIds,
          title: action.title,
          planUri: action.planUri,
          planContent: action.planContent,
          insertAt: action.insertAt,
        },
        now,
      );
      recordUserChange(
        next,
        `Created folded PLAN ${res.planId} ("${res.title}") from ${res.removedCount} CONFIRM items in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'toggle_confirm_fold': {
      const goal = resolveTargetGoal(next, action.goalId);
      const item = goal.confirms.find((c) => c.id === action.itemId);
      if (!item) throw new Error(`CONFIRM "${action.itemId}" not found.`);
      item.folded = item.folded === false ? true : false;
      item.updatedAt = now;
      goal.updatedAt = now;
      next.revision += 1;
      next.updatedAt = now;
      return next;
    }
  }
}

export function markAgentSeen(board: ConversationBoard): ConversationBoard {
  const next = structuredClone(board);
  next.lastAgentSeenRevision = next.revision;
  next.pendingUserChanges = [];
  return next;
}
