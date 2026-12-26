import React, { memo, useState } from 'react';
import type { ConfirmItem, ForkItem, GoalCard as GoalCardModel, ItemKind, TodoItem, UiAction } from '../../shared/types.js';
import { InlineEdit } from './InlineEdit.js';
import { type AttachedItemRef, ItemSection } from './ItemSection.js';

interface GoalCardProps {
  goal: GoalCardModel;
  isActiveGoal: boolean;
  allGoals: GoalCardModel[];
  canSendMessage: boolean;
  canUpdateContext: boolean;
  attachedKeys: Set<string>;
  onMutate: (action: UiAction) => Promise<unknown>;
  onDiscussTodo: (goal: GoalCardModel, todo: TodoItem) => Promise<void>;
  onBranchAndDiscussFork: (goal: GoalCardModel, fork: ForkItem) => Promise<void>;
  onOpenPlan: (goal: GoalCardModel, confirm: ConfirmItem) => Promise<void>;
  onRequestAiPlan: (goal: GoalCardModel, selectedConfirms: ConfirmItem[], title: string) => Promise<void>;
  onRequestAiGroup: (
    goal: GoalCardModel,
    kind: ItemKind,
    selectedItems: Array<{ id: string; text: string; detail?: string }>,
    suggestedTitle: string,
  ) => Promise<void>;
  onJumpToGoal: (goalId: string) => void;
  onToggleAttach: (item: AttachedItemRef) => void;
}

function buildGoalAttachRef(goal: GoalCardModel): AttachedItemRef {
  const lines = [`[Dialog Outline — GOAL ${goal.id}: "${goal.title}" (${goal.status})]`];
  if (goal.todos.length > 0) {
    lines.push(
      'TODO:',
      ...goal.todos.map((t) =>
        `- [${t.done ? 'x' : ' '}] ${t.text}${t.detail ? ` (${t.detail})` : ''}`,
      ),
    );
  }
  if (goal.confirms.length > 0) {
    lines.push(
      'CONFIRM:',
      ...goal.confirms.map((c) => `- ${c.text}${c.detail ? ` (${c.detail})` : ''}`),
    );
  }
  if (goal.forks.length > 0) {
    lines.push(
      'FORK:',
      ...goal.forks.map((f) => `- (${f.status}) ${f.text}${f.detail ? ` (${f.detail})` : ''}`),
    );
  }
  const shortTitle = goal.title.length > 32 ? `${goal.title.slice(0, 31)}…` : goal.title;
  return {
    key: `${goal.id}:goal`,
    label: `GOAL: ${shortTitle}`,
    text: lines.join('\n'),
  };
}

export const GoalCard = memo(function GoalCard({
  goal,
  isActiveGoal,
  allGoals,
  canSendMessage,
  canUpdateContext,
  attachedKeys,
  onMutate,
  onDiscussTodo,
  onBranchAndDiscussFork,
  onOpenPlan,
  onRequestAiPlan,
  onRequestAiGroup,
  onJumpToGoal,
  onToggleAttach,
}: GoalCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergedTitle, setMergedTitle] = useState('');

  const otherGoals = allGoals.filter((g) => g.id !== goal.id);
  const openTodos = goal.todos.filter((t) => !t.done).length;
  const openForks = goal.forks.filter((f) => f.status === 'open').length;
  const parentGoal = goal.parentGoalId
    ? allGoals.find((g) => g.id === goal.parentGoalId)
    : undefined;

  const openMergePanel = () => {
    if (otherGoals.length === 0) return;
    const defaultTarget =
      otherGoals.find((g) => g.status === 'active') ?? otherGoals[otherGoals.length - 1]!;
    setMergeTargetId(defaultTarget.id);
    setMergedTitle(defaultTarget.title);
    setConfirmDelete(false);
    setMerging(true);
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeTargetId) return;
    const targetId = mergeTargetId;
    const title = mergedTitle.trim();
    setMerging(false);
    const ok = await onMutate({
      type: 'merge_goals',
      sourceGoalId: goal.id,
      targetGoalId: targetId,
      ...(title ? { mergedTitle: title } : {}),
    });
    if (ok !== false) {
      requestAnimationFrame(() => {
        document.getElementById(`goal-${targetId}`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      });
    }
  };

  const goalAttachRef = buildGoalAttachRef(goal);
  const isGoalAttached = attachedKeys.has(goalAttachRef.key);

  const cardClasses = [
    'goal-card',
    isActiveGoal && goal.status === 'active' ? 'is-active' : '',
    goal.status === 'done' ? 'is-done' : '',
    goal.folded ? 'is-folded' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article id={`goal-${goal.id}`} className={cardClasses}>
      <div
        className="goal-header"
        role="button"
        tabIndex={0}
        aria-expanded={!goal.folded}
        onClick={() => void onMutate({ type: 'toggle_fold', goalId: goal.id })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void onMutate({ type: 'toggle_fold', goalId: goal.id });
          }
        }}
      >
        <span className={`goal-chevron${goal.folded ? '' : ' expanded'}`} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path
              d="M6 4l4 4-4 4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>

        <span className={`status-badge ${goal.status}`}>
          {goal.status === 'done' ? '✓ Done' : 'Active'}
        </span>

        <div className="goal-title-wrap">
          {goal.folded ? (
            <span className="goal-title" title={goal.title}>
              {goal.title}
            </span>
          ) : (
            <InlineEdit
              value={goal.title}
              className="goal-title"
              stopClickPropagation
              onSave={(next) =>
                void onMutate({ type: 'rename_goal', goalId: goal.id, title: next })
              }
            />
          )}

          {goal.folded && (
            <div className="goal-counters">
              <span className={openTodos > 0 ? 'counter-todo-open' : ''}>
                {openTodos} TODO
              </span>
              <span>· {goal.confirms.length} ✓</span>
              <span>· {openForks} ⑂</span>
              {parentGoal && <span>· ↳ {parentGoal.id}</span>}
            </div>
          )}
        </div>

        <div className="goal-header-actions" onClick={(e) => e.stopPropagation()}>
          {!confirmDelete ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-tiny"
                title={
                  goal.status === 'done'
                    ? 'Reopen GOAL as active'
                    : 'Mark GOAL done (auto-folds)'
                }
                onClick={() =>
                  void onMutate({
                    type: 'set_goal_status',
                    goalId: goal.id,
                    status: goal.status === 'done' ? 'active' : 'done',
                  })
                }
              >
                {goal.status === 'done' ? 'Reopen' : 'Done'}
              </button>
              {canUpdateContext && (
                <button
                  type="button"
                  className={`icon-btn${isGoalAttached ? ' active' : ''}`}
                  title={
                    isGoalAttached
                      ? 'Detach GOAL summary from next message'
                      : 'Attach GOAL summary to next message'
                  }
                  aria-label="Attach GOAL to next message"
                  onClick={() => onToggleAttach(goalAttachRef)}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
              {!goal.folded && otherGoals.length > 0 && (
                <button
                  type="button"
                  className={`icon-btn${merging ? ' active' : ''}`}
                  title="Merge this GOAL into another GOAL"
                  aria-label="Merge GOAL"
                  onClick={() => (merging ? setMerging(false) : openMergePanel())}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M4 3v4a3 3 0 0 0 3 3h5M12 3v10M9.5 7.5L12 10l-2.5 2.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              )}
              {!goal.folded && (
                <button
                  type="button"
                  className="icon-btn danger"
                  title="Delete GOAL"
                  aria-label="Delete GOAL"
                  onClick={() => {
                    setMerging(false);
                    setConfirmDelete(true);
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5"
                      stroke="currentColor"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              )}
            </>
          ) : (
            <span className="confirm-delete-row">
              <button
                type="button"
                className="btn btn-tiny btn-danger-solid"
                onClick={() => {
                  setConfirmDelete(false);
                  void onMutate({ type: 'delete_goal', goalId: goal.id });
                }}
              >
                Delete
              </button>
              <button
                type="button"
                className="btn btn-tiny"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </span>
          )}
        </div>
      </div>

      {!goal.folded && (
        <div className="goal-body">
          {merging && otherGoals.length > 0 && (
            <form className="merge-panel" onSubmit={handleConfirmMerge}>
              <div className="merge-panel-title">
                <span>Merge &ldquo;{goal.title}&rdquo; into another GOAL</span>
              </div>
              <div className="merge-field">
                <label className="merge-label" htmlFor={`merge-target-${goal.id}`}>
                  Target GOAL
                </label>
                <select
                  id={`merge-target-${goal.id}`}
                  className="conv-switcher"
                  value={mergeTargetId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const prevTarget = otherGoals.find((g) => g.id === mergeTargetId);
                    const nextTarget = otherGoals.find((g) => g.id === nextId);
                    setMergeTargetId(nextId);
                    if (
                      nextTarget &&
                      (!mergedTitle.trim() || mergedTitle === prevTarget?.title)
                    ) {
                      setMergedTitle(nextTarget.title);
                    }
                  }}
                >
                  {otherGoals.map((other) => (
                    <option key={other.id} value={other.id}>
                      [{other.id}] {other.title} ({other.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="merge-field">
                <label className="merge-label" htmlFor={`merge-title-${goal.id}`}>
                  <span>Merged title</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-tiny"
                    onClick={() => setMergedTitle(goal.title)}
                  >
                    Use this title
                  </button>
                </label>
                <input
                  id={`merge-title-${goal.id}`}
                  className="text-input"
                  value={mergedTitle}
                  onChange={(e) => setMergedTitle(e.target.value)}
                  placeholder="Title for the merged GOAL"
                />
              </div>
              <p className="merge-hint">
                Combines all TODO, CONFIRM, and FORK items into one card (deduplicated).
              </p>
              <div className="merge-actions">
                <button
                  type="button"
                  className="btn btn-tiny"
                  onClick={() => setMerging(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-tiny"
                  disabled={!mergeTargetId || !mergedTitle.trim()}
                >
                  Merge GOALs
                </button>
              </div>
            </form>
          )}

          {parentGoal && (
            <button
              type="button"
              className="lineage-chip"
              onClick={() => onJumpToGoal(parentGoal.id)}
            >
              ↳ branched from {parentGoal.id}: {parentGoal.title}
            </button>
          )}

          <ItemSection
            goal={goal}
            kind="todo"
            allGoals={allGoals}
            canSendMessage={canSendMessage}
            canUpdateContext={canUpdateContext}
            attachedKeys={attachedKeys}
            onMutate={onMutate}
            onDiscussTodo={onDiscussTodo}
            onBranchAndDiscussFork={onBranchAndDiscussFork}
            onOpenPlan={onOpenPlan}
            onRequestAiPlan={onRequestAiPlan}
            onRequestAiGroup={onRequestAiGroup}
            onJumpToGoal={onJumpToGoal}
            onToggleAttach={onToggleAttach}
          />
          <ItemSection
            goal={goal}
            kind="confirm"
            allGoals={allGoals}
            canSendMessage={canSendMessage}
            canUpdateContext={canUpdateContext}
            attachedKeys={attachedKeys}
            onMutate={onMutate}
            onDiscussTodo={onDiscussTodo}
            onBranchAndDiscussFork={onBranchAndDiscussFork}
            onOpenPlan={onOpenPlan}
            onRequestAiPlan={onRequestAiPlan}
            onRequestAiGroup={onRequestAiGroup}
            onJumpToGoal={onJumpToGoal}
            onToggleAttach={onToggleAttach}
          />
          <ItemSection
            goal={goal}
            kind="fork"
            allGoals={allGoals}
            canSendMessage={canSendMessage}
            canUpdateContext={canUpdateContext}
            attachedKeys={attachedKeys}
            onMutate={onMutate}
            onDiscussTodo={onDiscussTodo}
            onBranchAndDiscussFork={onBranchAndDiscussFork}
            onOpenPlan={onOpenPlan}
            onRequestAiPlan={onRequestAiPlan}
            onRequestAiGroup={onRequestAiGroup}
            onJumpToGoal={onJumpToGoal}
            onToggleAttach={onToggleAttach}
          />
        </div>
      )}
    </article>
  );
});
