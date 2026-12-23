export type GoalStatus = 'active' | 'done';
export type ForkStatus = 'open' | 'promoted' | 'dismissed';
export type ItemKind = 'todo' | 'confirm' | 'fork';

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  updatedAt: string;
}

export interface ConfirmItem {
  id: string;
  text: string;
  kind?: 'item' | 'plan';
  planUri?: string;
  planContent?: string;
  sourceConfirmCount?: number;
  folded?: boolean;
  updatedAt: string;
}

export interface ForkItem {
  id: string;
  text: string;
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
  recentConversations: ConversationSummary[];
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
      todos?: string[];
      confirms?: string[];
      forks?: string[];
    }
  | {
      type: 'update_item';
      goalId?: string;
      kind: ItemKind;
      itemId: string;
      text?: string;
      done?: boolean;
      forkStatus?: ForkStatus;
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
    };

export type UiAction =
  | { type: 'create_goal'; title: string }
  | { type: 'rename_goal'; goalId: string; title: string }
  | { type: 'toggle_fold'; goalId: string }
  | { type: 'fold_all' }
  | { type: 'unfold_active' }
  | { type: 'set_goal_status'; goalId: string; status: GoalStatus }
  | { type: 'delete_goal'; goalId: string }
  | { type: 'add_item'; goalId: string; kind: ItemKind; text: string }
  | { type: 'update_item'; goalId: string; kind: ItemKind; itemId: string; text: string }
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
  | { type: 'toggle_confirm_fold'; goalId: string; itemId: string };
