export type GoalStatus = 'active' | 'done';
export type ForkStatus = 'open' | 'promoted' | 'dismissed';
export type ItemKind = 'todo' | 'confirm' | 'fork';

export type ItemInput =
  | string
  | {
      text: string;
      detail?: string;
    };

export interface ItemGroup {
  id: string;
  kind: ItemKind;
  title: string;
  folded: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TodoItem {
  id: string;
  text: string;
  detail?: string;
  detailFolded?: boolean;
  groupId?: string;
  done: boolean;
  updatedAt: string;
}

export interface ConfirmItem {
  id: string;
  text: string;
  detail?: string;
  detailFolded?: boolean;
  groupId?: string;
  kind?: 'item' | 'plan';
  planUri?: string;
  planPreview?: string;
  planContent?: string;
  sourceConfirmCount?: number;
  folded?: boolean;
  updatedAt: string;
}

export interface ForkItem {
  id: string;
  text: string;
  detail?: string;
  detailFolded?: boolean;
  groupId?: string;
  status: ForkStatus;
  promotedGoalId?: string;
  updatedAt: string;
}

export interface GoalCard {
  id: string;
  title: string;
  status: GoalStatus;
  folded: boolean;
  parentGoalId?: string;
  originForkId?: string;
  groups?: ItemGroup[];
  todos: TodoItem[];
  confirms: ConfirmItem[];
  forks: ForkItem[];
  createdAt: string;
  updatedAt: string;
}

export interface UserChangeEvent {
  revision: number;
  summary: string;
  at: string;
}

export interface ConversationBoard {
  schemaVersion: 1;
  conversationId: string;
  revision: number;
  lastAgentSeenRevision: number;
  pendingUserChanges: UserChangeEvent[];
  nextIds: {
    goal: number;
    todo: number;
    confirm: number;
    fork: number;
    group?: number;
  };
  activeGoalId: string | null;
  goals: GoalCard[];
  updatedAt: string;
}

export interface ConversationSummary {
  conversationId: string;
  activeGoalTitle: string | null;
  goalCount: number;
  openTodoCount: number;
  updatedAt: string;
}

export interface BoardPayload {
  [key: string]: unknown;
  board: ConversationBoard;
  recentConversations?: ConversationSummary[];
  resolvedFromFallback?: boolean;
}

export type AgentOperation =
  | {
      type: 'start_goal';
      title: string;
    }
  | {
      type: 'update_goal';
      goalId?: string;
      title?: string;
      status?: GoalStatus;
      folded?: boolean;
    }
  | {
      type: 'add_items';
      goalId?: string;
      insertAt?: number;
      groupId?: string;
      todos?: ItemInput[];
      confirms?: ItemInput[];
      forks?: ItemInput[];
    }
  | {
      type: 'update_item';
      goalId?: string;
      kind: ItemKind;
      itemId: string;
      text?: string;
      detail?: string;
      done?: boolean;
      forkStatus?: ForkStatus;
      groupId?: string | null;
    }
  | {
      type: 'remove_item';
      goalId?: string;
      kind: ItemKind;
      itemId: string;
    }
  | {
      type: 'promote_fork';
      goalId?: string;
      forkId: string;
      newGoalTitle?: string;
    }
  | {
      type: 'merge_goals';
      sourceGoalId: string;
      targetGoalId: string;
      mergedTitle?: string;
    }
  | {
      type: 'reorder_item';
      goalId?: string;
      kind: ItemKind;
      itemId: string;
      toIndex: number;
    }
  | {
      type: 'create_plan_from_confirms';
      goalId?: string;
      sourceConfirmIds?: string[];
      title: string;
      planPath?: string;
      planUri?: string;
      planContent?: string;
      insertAt?: number;
    }
  | {
      type: 'group_items';
      goalId?: string;
      kind: ItemKind;
      itemIds: string[];
      title: string;
      folded?: boolean;
    }
  | {
      type: 'update_group';
      goalId?: string;
      groupId: string;
      title?: string;
      folded?: boolean;
    }
  | {
      type: 'ungroup_items';
      goalId?: string;
      groupId: string;
    };

export type UiAction =
  | { type: 'create_goal'; title: string }
  | { type: 'rename_goal'; goalId: string; title: string }
  | { type: 'toggle_fold'; goalId: string }
  | { type: 'fold_all' }
  | { type: 'unfold_active' }
  | { type: 'set_goal_status'; goalId: string; status: GoalStatus }
  | { type: 'delete_goal'; goalId: string }
  | { type: 'add_item'; goalId: string; kind: ItemKind; text: string; detail?: string; groupId?: string }
  | { type: 'update_item'; goalId: string; kind: ItemKind; itemId: string; text?: string; detail?: string }
  | { type: 'toggle_item_detail'; goalId: string; kind: ItemKind; itemId: string }
  | { type: 'toggle_todo'; goalId: string; itemId: string; done?: boolean }
  | { type: 'promote_todo_to_confirm'; goalId: string; itemId: string; confirmText?: string }
  | { type: 'delete_item'; goalId: string; kind: ItemKind; itemId: string }
  | { type: 'promote_fork'; goalId: string; forkId: string; newGoalTitle?: string }
  | { type: 'dismiss_fork'; goalId: string; forkId: string }
  | { type: 'merge_goals'; sourceGoalId: string; targetGoalId: string; mergedTitle?: string }
  | { type: 'reorder_item'; goalId: string; kind: ItemKind; itemId: string; toIndex: number }
  | {
      type: 'create_plan_from_confirms';
      goalId: string;
      sourceConfirmIds?: string[];
      title: string;
      planUri?: string;
      planContent?: string;
      insertAt?: number;
    }
  | { type: 'toggle_confirm_fold'; goalId: string; itemId: string }
  | { type: 'group_items'; goalId: string; kind: ItemKind; itemIds: string[]; title: string; folded?: boolean }
  | { type: 'rename_group'; goalId: string; groupId: string; title: string }
  | { type: 'toggle_group_fold'; goalId: string; groupId: string }
  | { type: 'ungroup_items'; goalId: string; groupId: string }
  | { type: 'remove_from_group'; goalId: string; kind: ItemKind; itemId: string };
