import type {
  AgentOperation,
  ConfirmItem,
  ConversationBoard,
  GoalCard,
  ItemGroup,
  ItemInput,
  ItemKind,
  UiAction,
} from '../shared/types.js';

const MAX_PENDING_USER_CHANGES = 20;
const PLAN_PREVIEW_MAX_CHARS = 360;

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
    nextIds: { goal: 1, todo: 1, confirm: 1, fork: 1, group: 1 },
    activeGoalId: null,
    goals: [],
    updatedAt: now,
  };
}

export function buildPlanPreview(markdown: string): string {
  const trimmed = markdown.trim();
  if (trimmed.length <= PLAN_PREVIEW_MAX_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, PLAN_PREVIEW_MAX_CHARS - 1).trimEnd()}…`;
}

function normalizeText(raw: string): string {
  return raw.trim();
}

function normalizeOptionalDetail(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseItemInput(input: ItemInput): { text: string; detail?: string } {
  if (typeof input === 'string') {
    return { text: normalizeText(input) };
  }
  return {
    text: normalizeText(input.text),
    detail: normalizeOptionalDetail(input.detail),
  };
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function ensureGroups(goal: GoalCard): ItemGroup[] {
  if (!goal.groups) {
    goal.groups = [];
  }
  return goal.groups;
}

function allocateGroupId(board: ConversationBoard): string {
  if (!board.nextIds.group || board.nextIds.group < 1) {
    board.nextIds.group = 1;
  }
  return `grp${board.nextIds.group++}`;
}

function getSectionList(
  goal: GoalCard,
  kind: ItemKind,
): Array<{ id: string; text: string; detail?: string; detailFolded?: boolean; groupId?: string; updatedAt: string }> {
  return kind === 'todo' ? goal.todos : kind === 'confirm' ? goal.confirms : goal.forks;
}

function pruneEmptyGroups(goal: GoalCard): void {
  if (!goal.groups || goal.groups.length === 0) return;
  const activeGroupIds = new Set<string>();
  for (const t of goal.todos) if (t.groupId) activeGroupIds.add(t.groupId);
  for (const c of goal.confirms) if (c.groupId) activeGroupIds.add(c.groupId);
  for (const f of goal.forks) if (f.groupId) activeGroupIds.add(f.groupId);
  goal.groups = goal.groups.filter((g) => activeGroupIds.has(g.id));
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
    groups: [],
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

function validateTargetGroupId(goal: GoalCard, kind: ItemKind, groupId?: string): string | undefined {
  if (!groupId) return undefined;
  const exists = (goal.groups ?? []).some((g) => g.id === groupId && g.kind === kind);
  if (!exists) {
    throw new Error(`Folder "${groupId}" was not found in ${kind.toUpperCase()} of GOAL "${goal.id}".`);
  }
  return groupId;
}

function addItemToGoal(
  board: ConversationBoard,
  goal: GoalCard,
  kind: ItemKind,
  input: ItemInput,
  now: string,
  insertIndex?: number,
  groupId?: string,
): { added: boolean; id?: string; text: string } {
  const { text, detail } = parseItemInput(input);
  if (!text) {
    return { added: false, text: '' };
  }
  const key = normalizeKey(text);
  const validGroupId = validateTargetGroupId(goal, kind, groupId);
  const detailFields = detail ? { detail, detailFolded: true } : {};
  const groupField = validGroupId ? { groupId: validGroupId } : {};

  // If inserting into an existing group without explicit insertIndex, place at end of that group
  const resolvePos = (list: Array<{ groupId?: string }>): number => {
    if (insertIndex !== undefined) {
      return clampInsertIndex(insertIndex, list.length);
    }
    if (validGroupId) {
      let lastMemberIdx = -1;
      for (let i = 0; i < list.length; i++) {
        if (list[i]?.groupId === validGroupId) lastMemberIdx = i;
      }
      if (lastMemberIdx !== -1) return lastMemberIdx + 1;
    }
    return list.length;
  };

  if (kind === 'todo') {
    if (goal.todos.some((t) => normalizeKey(t.text) === key)) {
      return { added: false, text };
    }
    const id = `t${board.nextIds.todo++}`;
    const pos = resolvePos(goal.todos);
    goal.todos.splice(pos, 0, { id, text, ...detailFields, ...groupField, done: false, updatedAt: now });
    goal.updatedAt = now;
    return { added: true, id, text };
  }

  if (kind === 'confirm') {
    if (goal.confirms.some((c) => normalizeKey(c.text) === key)) {
      return { added: false, text };
    }
    const id = `c${board.nextIds.confirm++}`;
    const pos = resolvePos(goal.confirms);
    goal.confirms.splice(pos, 0, { id, text, ...detailFields, ...groupField, updatedAt: now });
    goal.updatedAt = now;
    return { added: true, id, text };
  }

  if (goal.forks.some((f) => normalizeKey(f.text) === key)) {
    return { added: false, text };
  }
  const id = `f${board.nextIds.fork++}`;
  const pos = resolvePos(goal.forks);
  goal.forks.splice(pos, 0, { id, text, ...detailFields, ...groupField, status: 'open', updatedAt: now });
  goal.updatedAt = now;
  return { added: true, id, text };
}

function applyDetailUpdate(
  item: { detail?: string; detailFolded?: boolean },
  rawDetail: string | undefined,
): void {
  if (rawDetail === undefined) return;
  const clean = normalizeOptionalDetail(rawDetail);
  if (clean) {
    const hadDetail = Boolean(item.detail);
    item.detail = clean;
    if (!hadDetail) {
      item.detailFolded = true;
    }
  } else {
    delete item.detail;
    delete item.detailFolded;
  }
}

function groupItemsInternal(
  board: ConversationBoard,
  goal: GoalCard,
  kind: ItemKind,
  itemIds: string[],
  title: string,
  folded: boolean,
  now: string,
): { group: ItemGroup; count: number } {
  const cleanTitle = normalizeText(title);
  if (!cleanTitle) {
    throw new Error('Folder title cannot be empty.');
  }
  const uniqueIds = Array.from(new Set(itemIds));
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one bullet to group into a folder.');
  }

  const list = getSectionList(goal, kind);
  const selectedSet = new Set<string>();
  let earliestIdx = list.length;

  for (const id of uniqueIds) {
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) {
      throw new Error(`${kind.toUpperCase()} "${id}" not found in GOAL "${goal.id}".`);
    }
    if (kind === 'confirm') {
      const confirm = goal.confirms[idx];
      if (confirm?.kind === 'plan') {
        throw new Error(`PLAN "${id}" cannot be placed inside a bullet folder.`);
      }
    }
    selectedSet.add(id);
    if (idx < earliestIdx) earliestIdx = idx;
  }

  const groups = ensureGroups(goal);
  const group: ItemGroup = {
    id: allocateGroupId(board),
    kind,
    title: cleanTitle,
    folded,
    createdAt: now,
    updatedAt: now,
  };
  groups.push(group);

  // Move selected items contiguously to earliestIdx in original relative order,
  // preserving EVERY field of the original bullet intact except setting groupId.
  const selectedItems: typeof list = [];
  const remainingItems: typeof list = [];
  let insertAt = 0;

  for (let i = 0; i < list.length; i++) {
    const item = list[i]!;
    if (selectedSet.has(item.id)) {
      item.groupId = group.id;
      selectedItems.push(item);
    } else {
      if (i < earliestIdx) {
        insertAt += 1;
      }
      remainingItems.push(item);
    }
  }

  remainingItems.splice(insertAt, 0, ...selectedItems);
  list.splice(0, list.length, ...remainingItems);

  pruneEmptyGroups(goal);
  goal.updatedAt = now;
  return { group, count: selectedItems.length };
}

function ungroupItemsInternal(
  goal: GoalCard,
  groupId: string,
  now: string,
): { title: string; kind: ItemKind } {
  const groups = ensureGroups(goal);
  const idx = groups.findIndex((g) => g.id === groupId);
  if (idx === -1) {
    throw new Error(`Folder "${groupId}" was not found in GOAL "${goal.id}".`);
  }
  const [removed] = groups.splice(idx, 1);
  const list = getSectionList(goal, removed!.kind);
  for (const item of list) {
    if (item.groupId === groupId) {
      delete item.groupId;
    }
  }
  goal.updatedAt = now;
  return { title: removed!.title, kind: removed!.kind };
}

function removeFromGroupInternal(
  goal: GoalCard,
  kind: ItemKind,
  itemId: string,
  now: string,
): { text: string; oldGroupId?: string } {
  const list = getSectionList(goal, kind);
  const idx = list.findIndex((item) => item.id === itemId);
  if (idx === -1) {
    throw new Error(`${kind.toUpperCase()} "${itemId}" not found in GOAL "${goal.id}".`);
  }
  const item = list[idx]!;
  const oldGroupId = item.groupId;
  if (!oldGroupId) {
    return { text: item.text };
  }
  delete item.groupId;

  // Move the ungrouped item right after the remaining members of its former group
  let lastSiblingIdx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i]?.groupId === oldGroupId) lastSiblingIdx = i;
  }
  if (lastSiblingIdx > idx) {
    const [removed] = list.splice(idx, 1);
    if (removed) {
      list.splice(lastSiblingIdx, 0, removed);
    }
  }

  pruneEmptyGroups(goal);
  goal.updatedAt = now;
  return { text: item.text, oldGroupId };
}

function reorderItemInternal(
  goal: GoalCard,
  kind: ItemKind,
  itemId: string,
  toIndex: number,
  now: string,
): { moved: boolean; fromIndex: number; toIndex: number; text: string } {
  const list = getSectionList(goal, kind);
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
  includedConfirms: Array<{ text: string; detail?: string }>,
): string {
  const lines = [`# ${title}`, '', `_From GOAL [${goal.id}]: ${goal.title}_`];
  if (includedConfirms.length > 0) {
    lines.push('', '## Confirmed Decisions');
    for (const item of includedConfirms) {
      lines.push(`- ${item.text}`);
      if (item.detail) {
        const detailLines = item.detail.split('\n');
        for (const dl of detailLines) {
          lines.push(`  - ${dl}`);
        }
      }
    }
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
  const matchedItems: Array<{ text: string; detail?: string }> = [];

  if (params.sourceConfirmIds !== undefined) {
    for (const rawId of params.sourceConfirmIds) {
      const item = goal.confirms.find((c) => c.id === rawId);
      if (!item) {
        throw new Error(`CONFIRM "${rawId}" not found in GOAL "${goal.id}".`);
      }
      if (!matchedIds.has(item.id)) {
        matchedIds.add(item.id);
        matchedItems.push({ text: item.text, detail: item.detail });
      }
    }
  } else {
    for (const item of goal.confirms) {
      if (item.kind !== 'plan') {
        matchedIds.add(item.id);
        matchedItems.push({ text: item.text, detail: item.detail });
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
    pruneEmptyGroups(goal);
  }

  const planId = `c${board.nextIds.confirm++}`;
  const planContent = cleanContent
    ? `${cleanContent}\n`
    : buildDefaultPlanMarkdown(goal, cleanTitle, matchedItems);
  const pos = clampInsertIndex(params.insertAt, goal.confirms.length);

  goal.confirms.splice(pos, 0, {
    id: planId,
    text: cleanTitle,
    kind: 'plan',
    folded: true,
    sourceConfirmCount: matchedIds.size,
    ...(params.planUri ? { planUri: params.planUri } : {}),
    planPreview: buildPlanPreview(planContent),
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

  // Merge groups from source into target (remapping any colliding group IDs)
  const targetGroups = ensureGroups(target);
  const groupIdMap = new Map<string, string>();
  for (const srcGroup of source.groups ?? []) {
    const newId = targetGroups.some((g) => g.id === srcGroup.id)
      ? allocateGroupId(board)
      : srcGroup.id;
    groupIdMap.set(srcGroup.id, newId);
    targetGroups.push({ ...srcGroup, id: newId, updatedAt: now });
  }
  const mapGroupId = (gid?: string): string | undefined =>
    gid ? (groupIdMap.get(gid) ?? gid) : undefined;

  // Merge TODOs (dedupe by normalized text, preserving completed state and detail)
  for (const todo of source.todos) {
    const key = normalizeKey(todo.text);
    const existing = target.todos.find((t) => normalizeKey(t.text) === key);
    if (existing) {
      if (todo.done && !existing.done) {
        existing.done = true;
        existing.updatedAt = now;
      }
      if (!existing.detail && todo.detail) {
        existing.detail = todo.detail;
        existing.detailFolded = true;
        existing.updatedAt = now;
      }
    } else {
      const id = target.todos.some((t) => t.id === todo.id)
        ? `t${board.nextIds.todo++}`
        : todo.id;
      const mappedGroupId = mapGroupId(todo.groupId);
      target.todos.push({
        ...todo,
        id,
        ...(mappedGroupId ? { groupId: mappedGroupId } : {}),
        updatedAt: now,
      });
    }
  }

  // Merge CONFIRMs (dedupe by normalized text, preserving detail)
  for (const confirm of source.confirms) {
    const key = normalizeKey(confirm.text);
    const existing = target.confirms.find((c) => normalizeKey(c.text) === key);
    if (existing) {
      if (!existing.detail && confirm.detail) {
        existing.detail = confirm.detail;
        existing.detailFolded = true;
        existing.updatedAt = now;
      }
    } else {
      const id = target.confirms.some((c) => c.id === confirm.id)
        ? `c${board.nextIds.confirm++}`
        : confirm.id;
      const mappedGroupId = mapGroupId(confirm.groupId);
      target.confirms.push({
        ...confirm,
        id,
        ...(mappedGroupId ? { groupId: mappedGroupId } : {}),
        updatedAt: now,
      });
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
      if (!existing.detail && fork.detail) {
        existing.detail = fork.detail;
        existing.detailFolded = true;
        existing.updatedAt = now;
      }
    } else {
      const id = target.forks.some((f) => f.id === fork.id)
        ? `f${board.nextIds.fork++}`
        : fork.id;
      const mappedGroupId = mapGroupId(fork.groupId);
      const cloned = {
        ...fork,
        id,
        ...(mappedGroupId ? { groupId: mappedGroupId } : {}),
        updatedAt: now,
      };
      if (cloned.promotedGoalId === source.id || cloned.promotedGoalId === target.id) {
        cloned.status = 'dismissed';
        delete cloned.promotedGoalId;
      }
      target.forks.push(cloned);
    }
  }

  pruneEmptyGroups(target);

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
      for (const item of op.todos ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + todoOffset : undefined;
        const res = addItemToGoal(board, goal, 'todo', item, now, idx, op.groupId);
        if (res.added) todoOffset += 1;
      }
      let confirmOffset = 0;
      for (const item of op.confirms ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + confirmOffset : undefined;
        const res = addItemToGoal(board, goal, 'confirm', item, now, idx, op.groupId);
        if (res.added) confirmOffset += 1;
      }
      let forkOffset = 0;
      for (const item of op.forks ?? []) {
        const idx = op.insertAt !== undefined ? op.insertAt + forkOffset : undefined;
        const res = addItemToGoal(board, goal, 'fork', item, now, idx, op.groupId);
        if (res.added) forkOffset += 1;
      }
      return;
    }

    case 'update_item': {
      const goal = resolveTargetGoal(board, op.goalId);
      const list = getSectionList(goal, op.kind);
      const item = list.find((it) => it.id === op.itemId);
      if (!item) {
        throw new Error(`${op.kind.toUpperCase()} "${op.itemId}" not found in GOAL "${goal.id}".`);
      }
      if (op.text !== undefined) {
        const clean = normalizeText(op.text);
        if (!clean) throw new Error(`${op.kind.toUpperCase()} text cannot be empty.`);
        item.text = clean;
      }
      applyDetailUpdate(item, op.detail);
      if (op.groupId !== undefined) {
        if (op.groupId === null || op.groupId === '') {
          delete item.groupId;
        } else {
          item.groupId = validateTargetGroupId(goal, op.kind, op.groupId);
        }
        pruneEmptyGroups(goal);
      }
      if (op.kind === 'todo' && op.done !== undefined) {
        const todo = goal.todos.find((t) => t.id === op.itemId);
        if (todo) todo.done = op.done;
      }
      if (op.kind === 'fork' && op.forkStatus !== undefined) {
        const fork = goal.forks.find((f) => f.id === op.itemId);
        if (fork) {
          fork.status = op.forkStatus;
          if (op.forkStatus !== 'promoted') {
            delete fork.promotedGoalId;
          }
        }
      }
      item.updatedAt = now;
      goal.updatedAt = now;
      return;
    }

    case 'remove_item': {
      const goal = resolveTargetGoal(board, op.goalId);
      const list = getSectionList(goal, op.kind);
      const idx = list.findIndex((it) => it.id === op.itemId);
      if (idx === -1) {
        throw new Error(`${op.kind.toUpperCase()} "${op.itemId}" not found in GOAL "${goal.id}".`);
      }
      list.splice(idx, 1);
      pruneEmptyGroups(goal);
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

    case 'group_items': {
      const goal = resolveTargetGoal(board, op.goalId);
      groupItemsInternal(board, goal, op.kind, op.itemIds, op.title, op.folded ?? true, now);
      return;
    }

    case 'update_group': {
      const goal = resolveTargetGoal(board, op.goalId);
      const group = (goal.groups ?? []).find((g) => g.id === op.groupId);
      if (!group) throw new Error(`Folder "${op.groupId}" was not found in GOAL "${goal.id}".`);
      if (op.title !== undefined) {
        const clean = normalizeText(op.title);
        if (!clean) throw new Error('Folder title cannot be empty.');
        group.title = clean;
      }
      if (op.folded !== undefined) {
        group.folded = op.folded;
      }
      group.updatedAt = now;
      goal.updatedAt = now;
      return;
    }

    case 'ungroup_items': {
      const goal = resolveTargetGoal(board, op.goalId);
      ungroupItemsInternal(goal, op.groupId, now);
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
      const res = addItemToGoal(
        next,
        goal,
        action.kind,
        action.detail !== undefined ? { text: action.text, detail: action.detail } : action.text,
        now,
        undefined,
        action.groupId,
      );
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
      const list = getSectionList(goal, action.kind);
      const item = list.find((it) => it.id === action.itemId);
      if (!item) throw new Error(`${action.kind.toUpperCase()} "${action.itemId}" not found.`);
      if (action.text !== undefined) {
        const clean = normalizeText(action.text);
        if (!clean) throw new Error('Item text cannot be empty.');
        item.text = clean;
      }
      applyDetailUpdate(item, action.detail);
      item.updatedAt = now;
      goal.updatedAt = now;
      recordUserChange(
        next,
        `Edited ${action.kind.toUpperCase()} ${action.itemId} ("${item.text}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'toggle_item_detail': {
      const goal = resolveTargetGoal(next, action.goalId);
      const list = getSectionList(goal, action.kind);
      const item = list.find((it) => it.id === action.itemId);
      if (!item) throw new Error(`${action.kind.toUpperCase()} "${action.itemId}" not found.`);
      item.detailFolded = item.detailFolded === false ? true : false;
      item.updatedAt = now;
      goal.updatedAt = now;
      next.revision += 1;
      next.updatedAt = now;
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
      const added = addItemToGoal(
        next,
        goal,
        'confirm',
        item.detail ? { text: confirmText, detail: item.detail } : confirmText,
        now,
      );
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
      const list = getSectionList(goal, action.kind);
      const idx = list.findIndex((it) => it.id === action.itemId);
      if (idx === -1) throw new Error(`${action.kind.toUpperCase()} "${action.itemId}" not found.`);
      const removedText = list[idx]?.text ?? '';
      list.splice(idx, 1);
      pruneEmptyGroups(goal);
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

    case 'group_items': {
      const goal = resolveTargetGoal(next, action.goalId);
      const { group, count } = groupItemsInternal(
        next,
        goal,
        action.kind,
        action.itemIds,
        action.title,
        action.folded ?? true,
        now,
      );
      recordUserChange(
        next,
        `Grouped ${count} ${action.kind.toUpperCase()} items into folder ${group.id} ("${group.title}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'rename_group': {
      const goal = resolveTargetGoal(next, action.goalId);
      const group = (goal.groups ?? []).find((g) => g.id === action.groupId);
      if (!group) throw new Error(`Folder "${action.groupId}" not found.`);
      const clean = normalizeText(action.title);
      if (!clean) throw new Error('Folder title cannot be empty.');
      group.title = clean;
      group.updatedAt = now;
      goal.updatedAt = now;
      recordUserChange(next, `Renamed folder ${group.id} to "${group.title}" in GOAL ${goal.id}`, now);
      return next;
    }

    case 'toggle_group_fold': {
      const goal = resolveTargetGoal(next, action.goalId);
      const group = (goal.groups ?? []).find((g) => g.id === action.groupId);
      if (!group) throw new Error(`Folder "${action.groupId}" not found.`);
      group.folded = !group.folded;
      group.updatedAt = now;
      goal.updatedAt = now;
      next.revision += 1;
      next.updatedAt = now;
      return next;
    }

    case 'ungroup_items': {
      const goal = resolveTargetGoal(next, action.goalId);
      const removed = ungroupItemsInternal(goal, action.groupId, now);
      recordUserChange(
        next,
        `Ungrouped ${removed.kind.toUpperCase()} folder ${action.groupId} ("${removed.title}") in GOAL ${goal.id}`,
        now,
      );
      return next;
    }

    case 'remove_from_group': {
      const goal = resolveTargetGoal(next, action.goalId);
      const res = removeFromGroupInternal(goal, action.kind, action.itemId, now);
      if (res.oldGroupId) {
        recordUserChange(
          next,
          `Removed ${action.kind.toUpperCase()} ${action.itemId} ("${res.text}") from folder ${res.oldGroupId} in GOAL ${goal.id}`,
          now,
        );
      }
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
