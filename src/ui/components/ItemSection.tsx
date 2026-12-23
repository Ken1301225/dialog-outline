import React, { useState } from 'react';
import { computeDropIndex, type DropPlacement } from '../../shared/reorder.js';
import type { ConfirmItem, ForkItem, GoalCard, ItemKind, TodoItem, UiAction } from '../../shared/types.js';
import { InlineEdit } from './InlineEdit.js';

export interface AttachedItemRef {
  key: string;
  label: string;
  text: string;
}

interface ItemSectionProps {
  goal: GoalCard;
  kind: ItemKind;
  allGoals: GoalCard[];
  canSendMessage: boolean;
  canUpdateContext: boolean;
  attachedKeys: Set<string>;
  onMutate: (action: UiAction) => Promise<unknown>;
  onDiscussTodo: (goal: GoalCard, todo: TodoItem) => Promise<void>;
  onBranchAndDiscussFork: (goal: GoalCard, fork: ForkItem) => Promise<void>;
  onJumpToGoal: (goalId: string) => void;
  onToggleAttach: (item: AttachedItemRef) => void;
}

const SECTION_META: Record<ItemKind, { title: string; placeholder: string }> = {
  todo: { title: 'TODO', placeholder: '+ Add item to check next...' },
  confirm: { title: 'CONFIRM', placeholder: '+ Add reached consensus...' },
  fork: { title: 'FORK', placeholder: '+ Add concurrent / branch idea...' },
};

function shortenLabel(prefix: string, text: string): string {
  const clean = text.trim();
  return clean.length > 36 ? `${prefix}: ${clean.slice(0, 35)}…` : `${prefix}: ${clean}`;
}

export function ItemSection({
  goal,
  kind,
  allGoals,
  canSendMessage,
  canUpdateContext,
  attachedKeys,
  onMutate,
  onDiscussTodo,
  onBranchAndDiscussFork,
  onJumpToGoal,
  onToggleAttach,
}: ItemSectionProps) {
  const [draft, setDraft] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ itemId: string; placement: DropPlacement } | null>(
    null,
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const meta = SECTION_META[kind];

  const sectionIds =
    kind === 'todo'
      ? goal.todos.map((t) => t.id)
      : kind === 'confirm'
        ? goal.confirms.map((c) => c.id)
        : goal.forks.map((f) => f.id);
  const itemsCount = sectionIds.length;
  const canReorder = itemsCount > 1;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    setDraft('');
    await onMutate({ type: 'add_item', goalId: goal.id, kind, text: trimmed });
  };

  const handleReorder = (itemId: string, toIndex: number) => {
    void onMutate({
      type: 'reorder_item',
      goalId: goal.id,
      kind,
      itemId,
      toIndex,
    });
  };

  const makeAttachRef = (itemId: string, itemText: string): AttachedItemRef => {
    const prefix = kind.toUpperCase();
    return {
      key: `${goal.id}:${kind}:${itemId}`,
      label: shortenLabel(prefix, itemText),
      text: `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] ${prefix} (${itemId}): ${itemText}`,
    };
  };

  const getRowClassName = (itemId: string, isAttached: boolean): string => {
    const classes = ['item-row'];
    if (isAttached) classes.push('is-attached');
    if (draggingId === itemId) classes.push('is-dragging');
    if (dropTarget && dropTarget.itemId === itemId && draggingId !== itemId) {
      classes.push(dropTarget.placement === 'before' ? 'drop-before' : 'drop-after');
    }
    return classes.join(' ');
  };

  const getDragProps = (itemId: string, index: number) => {
    const draggable = canReorder && editingItemId !== itemId;
    return {
      draggable,
      onDragStart: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggable) {
          e.preventDefault();
          return;
        }
        setDraggingId(itemId);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `${goal.id}:${kind}:${itemId}`);
      },
      onDragOver: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggingId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (draggingId === itemId) {
          if (dropTarget) setDropTarget(null);
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const placement: DropPlacement =
          e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
        if (
          !dropTarget ||
          dropTarget.itemId !== itemId ||
          dropTarget.placement !== placement
        ) {
          setDropTarget({ itemId, placement });
        }
      },
      onDragLeave: (e: React.DragEvent<HTMLLIElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget((prev) => (prev?.itemId === itemId ? null : prev));
        }
      },
      onDrop: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggingId) return;
        e.preventDefault();
        const fromIndex = sectionIds.indexOf(draggingId);
        const rect = e.currentTarget.getBoundingClientRect();
        const placement: DropPlacement =
          dropTarget?.itemId === itemId
            ? dropTarget.placement
            : e.clientY - rect.top < rect.height / 2
              ? 'before'
              : 'after';
        const movedId = draggingId;
        setDraggingId(null);
        setDropTarget(null);
        if (fromIndex === -1 || movedId === itemId) return;
        const toIndex = computeDropIndex(fromIndex, index, placement);
        if (toIndex !== fromIndex) {
          handleReorder(movedId, toIndex);
        }
      },
      onDragEnd: () => {
        setDraggingId(null);
        setDropTarget(null);
      },
    };
  };

  const renderDragGrip = () => {
    if (!canReorder) return null;
    return (
      <span className="drag-grip" title="Drag to rerank" aria-hidden="true">
        <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor">
          <circle cx="2" cy="2" r="1.1" />
          <circle cx="6" cy="2" r="1.1" />
          <circle cx="2" cy="6" r="1.1" />
          <circle cx="6" cy="6" r="1.1" />
          <circle cx="2" cy="10" r="1.1" />
          <circle cx="6" cy="10" r="1.1" />
        </svg>
      </span>
    );
  };

  const renderReorderControls = (itemId: string, index: number) => {
    if (!canReorder) return null;
    const kindLabel = kind.toUpperCase();
    return (
      <>
        {index >= 2 && (
          <button
            type="button"
            className="icon-btn"
            title={`Move ${kindLabel} to top (#1)`}
            aria-label={`Move ${kindLabel} to top`}
            onClick={() => handleReorder(itemId, 0)}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 3.5h9M8 13V6M5 8.5L8 5.5l3 3"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <span className="reorder-stepper">
          <button
            type="button"
            className="step-btn"
            disabled={index === 0}
            title="Move up (Shift+click: top)"
            aria-label={`Move ${kindLabel} up`}
            onClick={(e) => handleReorder(itemId, e.shiftKey ? 0 : index - 1)}
          >
            <svg width="9" height="7" viewBox="0 0 10 8" fill="none">
              <path
                d="M2 6l3-3.5L8 6"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="step-btn"
            disabled={index === itemsCount - 1}
            title="Move down (Shift+click: bottom)"
            aria-label={`Move ${kindLabel} down`}
            onClick={(e) => handleReorder(itemId, e.shiftKey ? itemsCount - 1 : index + 1)}
          >
            <svg width="9" height="7" viewBox="0 0 10 8" fill="none">
              <path
                d="M2 2l3 3.5L8 2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </span>
      </>
    );
  };

  const renderTodoRow = (todo: TodoItem, index: number) => {
    const attachRef = makeAttachRef(todo.id, todo.text);
    const isAttached = attachedKeys.has(attachRef.key);

    return (
      <li
        key={todo.id}
        className={getRowClassName(todo.id, isAttached)}
        {...getDragProps(todo.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading">
          <input
            type="checkbox"
            className="todo-checkbox"
            checked={todo.done}
            aria-label={`Mark TODO "${todo.text}" done`}
            onChange={(e) =>
              void onMutate({
                type: 'toggle_todo',
                goalId: goal.id,
                itemId: todo.id,
                done: e.target.checked,
              })
            }
          />
        </span>
        <div className="item-main">
          <InlineEdit
            value={todo.text}
            className={`item-text${todo.done ? ' is-done' : ''}`}
            onEditingChange={(ed) => setEditingItemId(ed ? todo.id : null)}
            onSave={(next) =>
              void onMutate({
                type: 'update_item',
                goalId: goal.id,
                kind: 'todo',
                itemId: todo.id,
                text: next,
              })
            }
          />
        </div>
        <div className="item-actions">
          {renderReorderControls(todo.id, index)}
          <button
            type="button"
            className="icon-btn success"
            title="Resolve TODO and add to CONFIRM"
            aria-label="Promote TODO to CONFIRM"
            onClick={() =>
              void onMutate({
                type: 'promote_todo_to_confirm',
                goalId: goal.id,
                itemId: todo.id,
              })
            }
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 8h7M6.5 5l3 3-3 3M11.5 5.5l1.5 1.5 2-2.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {canSendMessage && (
            <button
              type="button"
              className="icon-btn"
              title="Discuss this TODO in chat"
              aria-label="Discuss TODO in chat"
              onClick={() => void onDiscussTodo(goal, todo)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 3.5h11v7.5H6l-3.5 2.5V3.5Z"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach TODO to next message"
              onClick={() => onToggleAttach(attachRef)}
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
          <button
            type="button"
            className="icon-btn danger"
            title="Delete TODO"
            aria-label="Delete TODO"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'todo',
                itemId: todo.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  const renderConfirmRow = (confirm: ConfirmItem, index: number) => {
    const attachRef = makeAttachRef(confirm.id, confirm.text);
    const isAttached = attachedKeys.has(attachRef.key);

    return (
      <li
        key={confirm.id}
        className={getRowClassName(confirm.id, isAttached)}
        {...getDragProps(confirm.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading confirm-bullet" aria-hidden="true">
          ✓
        </span>
        <div className="item-main">
          <InlineEdit
            value={confirm.text}
            className="item-text"
            onEditingChange={(ed) => setEditingItemId(ed ? confirm.id : null)}
            onSave={(next) =>
              void onMutate({
                type: 'update_item',
                goalId: goal.id,
                kind: 'confirm',
                itemId: confirm.id,
                text: next,
              })
            }
          />
        </div>
        <div className="item-actions">
          {renderReorderControls(confirm.id, index)}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach CONFIRM to next message"
              onClick={() => onToggleAttach(attachRef)}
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
          <button
            type="button"
            className="icon-btn danger"
            title="Delete CONFIRM"
            aria-label="Delete CONFIRM"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'confirm',
                itemId: confirm.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  const renderForkRow = (fork: ForkItem, index: number) => {
    const attachRef = makeAttachRef(fork.id, fork.text);
    const isAttached = attachedKeys.has(attachRef.key);
    const promotedGoal = fork.promotedGoalId
      ? allGoals.find((g) => g.id === fork.promotedGoalId)
      : undefined;

    return (
      <li
        key={fork.id}
        className={getRowClassName(fork.id, isAttached)}
        {...getDragProps(fork.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading fork-bullet" aria-hidden="true">
          ⑂
        </span>
        <div className="item-main">
          <InlineEdit
            value={fork.text}
            className={`item-text${fork.status === 'dismissed' ? ' is-dismissed' : ''}`}
            onEditingChange={(ed) => setEditingItemId(ed ? fork.id : null)}
            onSave={(next) =>
              void onMutate({
                type: 'update_item',
                goalId: goal.id,
                kind: 'fork',
                itemId: fork.id,
                text: next,
              })
            }
          />
          {fork.status === 'promoted' && promotedGoal && (
            <button
              type="button"
              className="fork-promoted-chip"
              onClick={() => onJumpToGoal(promotedGoal.id)}
            >
              → Opened as {promotedGoal.id}: {promotedGoal.title}
            </button>
          )}
        </div>
        <div className="item-actions">
          {renderReorderControls(fork.id, index)}
          {fork.status !== 'promoted' && canSendMessage && (
            <button
              type="button"
              className="icon-btn"
              title="Branch into new active GOAL and discuss in chat"
              aria-label="Branch FORK into GOAL and discuss"
              onClick={() => void onBranchAndDiscussFork(goal, fork)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4.5 11.5L11.5 4.5M6 4.5h5.5V10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {fork.status !== 'promoted' && (
            <button
              type="button"
              className="icon-btn"
              title="Promote to new active GOAL card only (no chat message)"
              aria-label="Promote FORK to GOAL card"
              onClick={() =>
                void onMutate({
                  type: 'promote_fork',
                  goalId: goal.id,
                  forkId: fork.id,
                })
              }
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4 3v5.5A2.5 2.5 0 0 0 6.5 11H12M9.5 8.5L12 11l-2.5 2.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach FORK to next message"
              onClick={() => onToggleAttach(attachRef)}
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
          {fork.status !== 'promoted' && (
            <button
              type="button"
              className="icon-btn"
              title={fork.status === 'dismissed' ? 'Restore FORK' : 'Dismiss FORK'}
              aria-label={fork.status === 'dismissed' ? 'Restore FORK' : 'Dismiss FORK'}
              onClick={() =>
                void onMutate({
                  type: 'dismiss_fork',
                  goalId: goal.id,
                  forkId: fork.id,
                })
              }
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M3 8h10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon-btn danger"
            title="Delete FORK"
            aria-label="Delete FORK"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'fork',
                itemId: fork.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  return (
    <section className={`item-section ${kind}`}>
      <div className="section-header">
        <span className={`section-label ${kind}`}>
          {meta.title}
          <span className="section-count">({itemsCount})</span>
        </span>
      </div>
      {itemsCount > 0 && (
        <ul className="item-list">
          {kind === 'todo' && goal.todos.map(renderTodoRow)}
          {kind === 'confirm' && goal.confirms.map(renderConfirmRow)}
          {kind === 'fork' && goal.forks.map(renderForkRow)}
        </ul>
      )}
      <form className="add-item-form" onSubmit={handleAdd}>
        <input
          className="add-item-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={meta.placeholder}
          aria-label={`Add ${meta.title}`}
        />
      </form>
    </section>
  );
}
